"""Read chapter identity evidence and file metadata for one index refresh."""
import os
from pathlib import Path

from app.chapter_identity import storage_from_path
from app.workspace.service import EXTENSIONS, SKIP_DIRS


def scan_chapter_files(root: Path) -> dict[str, os.stat_result]:
    """Discover the same slot evidence as ChapterIndex, without reading text.

    No metadata survives this refresh. Directory entries never authorize a read:
    changed drafts still go through WorkspaceService.content, and the formal
    ledger and its source files are verified independently.
    """
    stats = {}
    stack = []
    for name in ('chapters', 'outlines', 'reviews', 'state/proposed'):
        folder = root
        for part in name.split('/'):
            folder = folder / part
            if folder.is_symlink() or folder.is_junction() or not folder.is_dir():
                break
        else:
            stack.append((folder, name))

    while stack:
        directory, parent = stack.pop()
        try:
            with os.scandir(directory) as entries:
                for entry in entries:
                    name = entry.name
                    if name.startswith('.') or name in SKIP_DIRS or '\\' in name or ':' in name:
                        continue
                    relative = parent + '/' + name
                    # Descendants cannot introduce a new slot below an unrelated
                    # top-level name. Retain plans and reviews used for bindings.
                    if storage_from_path(relative) is None:
                        continue
                    try:
                        if entry.is_symlink() or entry.is_junction():
                            continue
                        if entry.is_dir(follow_symlinks=False):
                            stack.append((entry.path, relative))
                        elif (os.path.splitext(name)[1].lower() in EXTENSIONS
                              and entry.is_file(follow_symlinks=False)):
                            stats[relative] = entry.stat(follow_symlinks=False)
                    except (FileNotFoundError, NotADirectoryError):
                        # One vanished entry must not hide its siblings.
                        continue
        except (FileNotFoundError, NotADirectoryError):
            # A queued directory disappeared during traversal.
            continue
    return stats
