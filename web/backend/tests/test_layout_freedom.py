"""Project-local layout preferences use the existing validated save/backup path."""
import json
from types import SimpleNamespace
import pytest
from pydantic import ValidationError
from app.studio import Preferences,WorkspaceView,scoped_preferences
from test_appearance import client_for

def arranged():
    return WorkspaceView(nav_side='end',reference_position='bottom',console_side='start',console_display='overlay',console_width=620,quick_tools=['plans','worldlogic','write']).model_dump()

def test_existing_preferences_save_and_restart_preserve_named_layouts(tmp_path,monkeypatch):
    registry=SimpleNamespace(get=lambda id:{'id':id})
    client,path=client_for(tmp_path,monkeypatch,registry)
    original=Preferences(font_size=23,autosave=True,workspaces={'novel_A':{'view':arranged(),'saved_layouts':[{'id':'a'*32,'name':'Research','view':arranged()}]},'novel_B':{'tabs':[]}}).model_dump()
    assert client.put('/api/studio/preferences',json=original).status_code==200
    saved=json.loads(path.read_text('utf8'))
    assert saved['workspaces']['novel_A']['view']['reference_position']=='bottom'
    assert saved['font_size']==23 and saved['autosave']
    # A fresh model validates the same persistent representation used by restore.
    restored=Preferences.model_validate(saved).model_dump()
    assert restored['workspaces']['novel_A']['saved_layouts'][0]['view']['quick_tools']==['plans','worldlogic','write']
    assert client.get('/api/studio/preferences').json()['preferences']['workspaces']==restored['workspaces']
    scoped=scoped_preferences(saved,'novel_A')
    assert set(scoped['workspaces'])=={'novel_A'}
    assert scoped['workspaces']['novel_A']['saved_layouts']==saved['workspaces']['novel_A']['saved_layouts']
    before=path.read_bytes()
    assert client.get('/api/studio/preferences').status_code==200
    assert path.read_bytes()==before

@pytest.mark.parametrize('patch',[{'nav_side':'floating'},{'reference_position':'script'},{'console_display':'force-write'},{'console_width':10000},{'quick_tools':['write','write']},{'quick_tools':['shell']},{'quick_tools':['write']*13},{'shell':'run'}])
def test_layout_rejects_unknown_commands_duplicates_and_unbounded_geometry(patch):
    with pytest.raises(ValidationError):WorkspaceView.model_validate({**arranged(),**patch})

@pytest.mark.parametrize('layouts',[
    [{'id':'../unsafe','name':'Name','view':{}}],
    [{'id':'a'*32,'name':'   ','view':{}}],
    [{'id':'a'*32,'name':'Name','view':{}}]*2,
    [{'id':f'{n:032x}','name':'Name','view':{}} for n in range(13)],
    [{'id':'a'*32,'name':'Name','view':{},'script':'run'}],
])
def test_named_layout_validation_also_protects_backup_import(layouts):
    with pytest.raises(ValidationError):Preferences(workspaces={'novel_A':{'saved_layouts':layouts}})

def test_legacy_layouts_need_no_migration_and_empty_shortcuts_are_valid():
    view=WorkspaceView.model_validate({'nav_open':False,'layout':{'manuscript':65,'reference':35}})
    assert view.nav_side=='start' and view.console_width==480 and view.quick_tools is None
    assert WorkspaceView(quick_tools=[]).quick_tools==[]
