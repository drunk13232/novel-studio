"""Read-only page selection for the writing sidebar and whole-book shelf.

The presentation layer supplies only matching localized captions. These strings
can affect search matches, but never grant access or trigger a file lookup.
"""
from collections import Counter
from typing import Annotated, Literal, get_args
import unicodedata

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator


PAGE_SIZE = 20
Key = Annotated[str, Field(max_length=1024)]
Label = Annotated[str, Field(max_length=4096)]


# Inspiration and the writing sidebar display the same rows in reading.json.
NoteStatus = Literal['OPEN', 'IN_PROGRESS', 'DONE', 'IGNORED', 'ARCHIVED']
NOTE_STATES = frozenset(get_args(NoteStatus))
TAG_LIMIT = 80
FACET_LIMIT = 48


def _normalize(value: str) -> str:
    return unicodedata.normalize('NFKC', value).lower()


def _validated_tags(values: list[str]) -> list[str]:
    names: dict[str, str] = {}
    for value in values:
        if not value.strip() or any(unicodedata.category(c) == 'Cc' for c in value):
            raise ValueError('Invalid note tag')
        names.setdefault(_normalize(value.strip()), value.strip())
    return list(names.values())


NoteTags = Annotated[list[Annotated[str, Field(strict=True, min_length=1, max_length=TAG_LIMIT)]],
                     Field(max_length=20), AfterValidator(_validated_tags)]


class ChapterCaption(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    chapter_id: Key = ''
    caption: Label


class NoteQuery(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    path: Key | None = None
    page: int = Field(default=1, ge=1, le=2_147_483_647)
    query: str = Field(default='', max_length=512)
    trash: bool = False
    pinned_only: bool = False
    quoted_only: bool = False
    status: NoteStatus | None = None
    tag: str = Field(default='', max_length=TAG_LIMIT)
    untagged: bool = False
    chapters: dict[Key, ChapterCaption] = Field(default_factory=dict, max_length=20000)
    characters: dict[Key, Label] = Field(default_factory=dict, max_length=20000)
    # Keep an open editor current even when a filter or a pin hides the row.
    watch_id: Key = ''
    locate_id: Key = ''

    @model_validator(mode='after')
    def validate_filter(self):
        if self.tag and (not self.tag.strip() or self.untagged):
            raise ValueError('Choose one tag filter')
        return self


class NoteFacets:
    """Counts are scoped to the current view, excluding only the counted filter."""

    def __init__(self, filters: NoteQuery):
        self.status = filters.status
        self.tag = _normalize(filters.tag.strip())
        self.untagged = filters.untagged
        self.states = Counter()
        self.names: dict[str, str] = {}
        self.tags = Counter()
        self.empty = 0

    def include(self, item: dict) -> bool:
        status = item.get('status')
        if not isinstance(status, str) or status not in NOTE_STATES:
            status = 'OPEN'
        status_ok = not self.status or status == self.status
        raw = item.get('tags')
        tags = {}
        if isinstance(raw, list):
            # Legacy tags remain searchable. Bound the filter suggestions even
            # for older clients which allowed arbitrarily long labels.
            for value in raw:
                if isinstance(value, str) and (name := value.strip()):
                    tags.setdefault(_normalize(name), name)
        if status_ok:
            if not tags:
                self.empty += 1
            for key, label in tags.items():
                if len(label) <= TAG_LIMIT:
                    self.names.setdefault(key, label)
                    self.tags[key] += 1
        tag_ok = not tags if self.untagged else (not self.tag or self.tag in tags)
        if tag_ok:
            self.states[status] += 1
        return status_ok and tag_ok

    def summary(self) -> dict:
        popular = self.tags.most_common(FACET_LIMIT)
        if self.tag in self.tags and self.tag not in dict(popular):
            popular[-1] = (self.tag, self.tags[self.tag])
        return {
            'states': dict(self.states), 'untagged': self.empty,
            'tags': [{'name': self.names[key], 'count': count} for key, count in popular],
        }


def _search_text(item: dict) -> str:
    fields = [item.get('text', '')]
    passage = item.get('passage')
    if isinstance(passage, dict):
        fields.append(passage.get('exact'))
    if isinstance(item.get('tags'), list):
        fields.extend(item['tags'])
    return _normalize(' '.join(value for value in fields if isinstance(value, str)))


class NoteIndex:
    """An in-memory view of one exact file revision, never shared with mutable shelf operations."""

    def __init__(self, row: dict):
        self.notes = row['notes']
        self.last_read = row.get('last_read')
        self._search: dict[int, str] = {}

    def _matches(self, i: int, item: dict, terms: tuple[str, ...], filters: NoteQuery) -> bool:
        if not terms:
            return True
        if i not in self._search:
            self._search[i] = _search_text(item)
        text = self._search[i]
        # Labels depend on the current language and current chapter identity.
        # They must not be cached with the saved note.
        fields = []
        path = item.get('path')
        if path and (link := filters.chapters.get(path)):
            if not item.get('chapter_id') or item['chapter_id'] == link.chapter_id:
                fields.append(_normalize(link.caption))
        who = item.get('character')
        if isinstance(who, str) and who in filters.characters:
            fields.append(_normalize(filters.characters[who]))
        return all(term in text or any(term in label for label in fields) for term in terms)

    def page(self, filters: NoteQuery, mark) -> dict:
        """Return a bounded slice and counts from one shelf revision, without sorting or mutating its lists."""
        terms = tuple(dict.fromkeys(_normalize(filters.query).split()))
        pinned, rest = [], []
        facets = NoteFacets(filters)
        total = 0
        watched = None
        for i, item in enumerate(reversed(self.notes)):
            if filters.path is not None and item.get('path') and item['path'] != filters.path:
                continue
            if bool(item.get('trashed')) != filters.trash:
                continue
            total += 1
            if filters.watch_id and item.get('id') == filters.watch_id:
                watched = item
            if filters.pinned_only and not item.get('pinned'):
                continue
            if filters.quoted_only and not item.get('passage'):
                continue
            if self._matches(i, item, terms, filters) and facets.include(item):
                (pinned if item.get('pinned') else rest).append(item)
        entries = pinned + rest
        pages = max(1, (len(entries) + PAGE_SIZE - 1) // PAGE_SIZE)
        page = min(filters.page, pages)
        if filters.locate_id:
            for i, item in enumerate(entries):
                if item.get('id') == filters.locate_id:
                    page = 1 + i // PAGE_SIZE
                    break
        offset = (page - 1) * PAGE_SIZE
        visible = entries[offset:offset + PAGE_SIZE]
        result = {'items': [mark(item) for item in visible], 'last_read': self.last_read,
                  'total': total, 'matched': len(entries), 'page': page, 'pages': pages, 'facets': facets.summary()}
        if filters.watch_id:
            # Avoid sending a second copy of a visible note.
            if watched is None or not any(item is watched for item in visible):
                result['watched'] = mark(watched) if watched is not None else None
        return result
