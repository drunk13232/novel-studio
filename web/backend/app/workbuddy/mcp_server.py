"""A packaged stdio MCP worker. The desktop remains the authority for all story IO."""
import argparse
import asyncio
import json
import re
from pathlib import Path

import httpx
import mcp.types as types
from mcp.server import Server
from mcp.server.stdio import stdio_server

from app.assistant.mcp_server import prepare_stdio
from app.version import release_info
from .protocol import CALL_PATH, CONNECTION_FILE, TOOLS


class ConnectionError(Exception):
    pass


def descriptor(profile):
    try:
        with (profile / CONNECTION_FILE).open(encoding='utf8') as stream:
            value = json.loads(stream.read(4096))
        port, token = value['port'], value['capability']
        if value['protocol'] != 1 or type(port) is not int or not 1 <= port <= 65535:
            raise ValueError
        if not isinstance(token, str) or not re.fullmatch(r'[a-zA-Z0-9_-]{43}', token):
            raise ValueError
    except (OSError, KeyError, TypeError, ValueError) as error:
        raise ConnectionError('请先打开此连接配置所对应的 Novel Studio。') from error
    return port, token


async def call_studio(profile, tool, arguments, client_name):
    port, token = descriptor(profile)
    async with httpx.AsyncClient(
        base_url=f'http://127.0.0.1:{port}', headers={'X-Novel-WorkBuddy': token},
        trust_env=False, follow_redirects=False, timeout=httpx.Timeout(25.0, connect=2.0),
    ) as client:
        try:
            probe = await client.get(CALL_PATH)
            if not probe.is_success or probe.json() != {'service': 'NovelStudioWorkBuddy', 'protocol': 1}:
                raise ConnectionError('本机 Novel Studio 连接已变化，请确认已启动配置对应的版本。')
            response = await client.post(CALL_PATH, json={
                'tool': tool, 'arguments': arguments, 'client': client_name,
            })
            value = response.json()
        except (httpx.HTTPError, ValueError) as error:
            message = '连接中断。可查看 Novel Studio 的 WorkBuddy 候选，再用同一请求重试。'
            raise ConnectionError(message) from error
        if not response.is_success:
            return {'ok': False, 'code': value.get('code', 'WORKBUDDY_REQUEST_REJECTED'),
                    'message': value.get('detail', 'Novel Studio 未完成请求。')}
        return {'ok': True, **value}


async def serve(profile):
    schemas = {name: model.model_json_schema() for name, (model, _) in TOOLS.items()}

    async def listing(context, params):
        return types.ListToolsResult(tools=[
            types.Tool(
                name=name, description=description, inputSchema=schemas[name],
                annotations=types.ToolAnnotations(
                    readOnlyHint=name not in {'select_project', 'propose_change', 'propose_state_update'}, destructiveHint=False,
                    idempotentHint=True, openWorldHint=False,
                ),
            )
            for name, (_, description) in TOOLS.items()
        ])

    async def calling(context, params):
        initialized = context.session.client_params
        info = initialized.client_info if initialized else None
        client = re.sub(r'[^\w .()+/-]', '', f'{info.name} {info.version}')[:100] if info else ''
        try:
            if params.name not in schemas:
                value = {'ok': False, 'message': '此操作未向 WorkBuddy 开放。'}
            else:
                value = await call_studio(profile, params.name, params.arguments or {}, client)
        except ConnectionError as error:
            value = {'ok': False, 'code': 'WORKBUDDY_CONNECTION_UNAVAILABLE', 'message': str(error)}
        return types.CallToolResult(
            isError=not value['ok'], structuredContent=value,
            content=[types.TextContent(type='text', text=json.dumps(value, ensure_ascii=False))],
        )

    server = Server(
        'NovelStudioWorkBuddy', version=release_info()['version'],
        instructions='开始写作协作时调用 get_work_status，先告诉作者当前编辑章及最近提交章。'
                     '尚未授权时先列书架并请求作者选书。写前读取本章大纲，Writer 使用作者确认的参考。'
                     '写后把事实、伏笔和人物知情变化及原文证据交给 propose_state_update。'
                     '使用回执报告实际阶段。正文改稿和 State 更新均由作者在 Novel Studio 审阅。',
        on_list_tools=listing, on_call_tool=calling, get_tool_input_schema=schemas.get,
    )
    async with stdio_server() as (reader, writer):
        await server.run(reader, writer, server.create_initialization_options())


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--workbuddy-mcp', action='store_true')
    parser.add_argument('--studio-data', required=True, type=Path)
    args = parser.parse_args()
    if not args.studio_data.is_absolute():
        parser.error('--studio-data requires an absolute path')
    prepare_stdio()
    asyncio.run(serve(args.studio_data))


if __name__ == '__main__':
    main()
