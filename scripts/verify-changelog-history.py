"""Conservation checks of the frozen component changelogs and the root changelog (stdlib only).

Releases up to 0.21.1 were cut per component by Release Please; their changelogs are frozen at
0.21.1. Every later release is one repository version vX.Y.Z whose section the release flow
prepends to the root CHANGELOG.md.

Run from any directory. Requires Git history containing the audited source commit.
"""
from __future__ import annotations

import collections
import hashlib
import json
import re
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.dont_write_bytecode = True
AUDIT = json.loads((ROOT / 'docs/deployment/changelog-history-audit.json').read_text())
REPOSITORY = 'quokkify/marketdesk'
# The last component release; the baseline tag v0.21.1 marks the same commit.
FROZEN_VERSION = '0.21.1'
BASELINE_TAG = 'v' + FROZEN_VERSION
COMPONENT_TAGS = {component: f'{component}-v{FROZEN_VERSION}' for component in AUDIT['targets']}
ROOT_CHANGELOG = 'CHANGELOG.md'
ROOT_RELEASE_HEADING = re.compile(
    r'## \[(\d+\.\d+\.\d+)\]\(https://github\.com/quokkify/marketdesk/compare/v(\d+\.\d+\.\d+)\.\.\.v\1\) \(\d{4}-\d{2}-\d{2}\)')


def git(*args: str) -> str:
    return subprocess.run(['git', *args], cwd=ROOT, capture_output=True, text=True, check=True).stdout


def digest(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def read_histories() -> dict[str, str]:
    return {component: (ROOT / path).read_text() for component, path in AUDIT['targets'].items()}


def verify_baseline(text: str, corrected: str) -> str:
    """Ignore only newer release blocks before the exact frozen baseline."""
    header, baseline = corrected.split('\n\n', 1)
    baseline = baseline.rstrip()
    heading = baseline.splitlines()[0]
    assert text.startswith(header + '\n\n'), 'document header'
    assert text.splitlines().count(heading) == 1, 'baseline heading'
    start = text.index('\n' + heading) + 1
    inherited = text.index('\n\n## Inherited legacy history', start)
    assert text[start:inherited] == baseline, 'baseline content'
    prefix = text[len(header) + 2:start]
    headings = re.findall(r'(?m)^## .+$', prefix)
    assert not prefix or (headings and prefix.startswith(headings[0] + '\n')), 'unexpected prefix'
    versions = []
    for release_heading in headings:
        match = re.fullmatch(r'## \[(\d+\.\d+\.\d+)\]\(https?://[^\s)]+\) \(\d{4}-\d{2}-\d{2}\)', release_heading)
        assert match is not None, 'prepended release heading'
        versions.append(tuple(map(int, match[1].split('.'))))
    baseline_match = re.match(r'## \[(\d+\.\d+\.\d+)\]', heading)
    assert baseline_match is not None, 'frozen baseline heading'
    baseline_version = baseline_match[1]
    versions.append(tuple(map(int, baseline_version.split('.'))))
    assert all(new > old for new, old in zip(versions, versions[1:])), 'release order'

    return '.'.join(map(str, versions[0]))


def verify_conservation(histories: dict[str, str]) -> None:
    assert set(histories) == set(AUDIT['targets']), 'component streams'
    expected = {component: [] for component in histories}
    for entry in AUDIT['entries']:
        for component in entry['components']:
            expected[component].append(entry['id'])
    for component, text in histories.items():
        ids = [int(value) for value in re.findall(r'<!-- legacy-entry:(\d+) -->', text)]
        assert collections.Counter(ids) == collections.Counter(expected[component]), component
        for entry_id in ids:
            entry = AUDIT['entries'][entry_id]
            marker = f"<!-- legacy-entry:{entry_id} -->"
            tail = text.split(marker, 1)[1].split('<!-- legacy-entry:', 1)[0]
            assert entry['text'] in tail, entry_id
            assert digest(entry['text']) == entry['content_sha256'], entry_id
            if entry['shared_only']:
                assert '_Shared/legacy provenance (archived here, not backend-only):_' in tail
        source_bullets = [e['text'] for e in AUDIT['entries'] if component in e['components']]
        legacy = text.split('## Inherited legacy history', 1)[1]
        assert collections.Counter(re.findall(r'(?m)^\* .+$', legacy)) == collections.Counter(source_bullets)
        for section in AUDIT['sections']:
            selected = [e for e in AUDIT['entries'] if e['section'] == section['id'] and component in e['components']]
            has_rich = section['id'] == 0 and component in AUDIT['rich_assignments']
            heading = section['heading'].replace('## ', '## Legacy ', 1)
            assert (heading in text) == bool(selected or has_rich), heading
            if selected:
                block = text.split(heading, 1)[1].split('\n## ', 1)[0]
                for entry in selected:
                    assert entry['text'] in block
                    assert entry['category'] in block
        for block in AUDIT['rich_blocks']:
            assert text.count(block) == int(component in AUDIT['rich_assignments'])


class HistoryChecks(unittest.TestCase):
    def test_source_inventory_is_complete(self):
        source = git('show', f"{AUDIT['source_commit']}:{AUDIT['source_path']}")
        self.assertEqual(digest(source), AUDIT['source_sha256'])
        self.assertEqual(len(source.encode()), AUDIT['source_bytes'])
        self.assertEqual(re.findall(r'(?m)^## .+$', source), [s['heading'] for s in AUDIT['sections']])
        self.assertEqual(re.findall(r'(?m)^\* .+$', source), [e['text'] for e in AUDIT['entries']])
        # Account for every non-whitespace source block, not only bullets.
        remainder = source
        for block in AUDIT['rich_blocks']:
            remainder = remainder.replace(block, '')
        remainder = re.sub(r'(?m)^#{1,3} .+$|^\* .+$', '', remainder)
        self.assertEqual(remainder.strip(), '')
        self.assertEqual(len(AUDIT['entries']), 282)
        commits = {sha for entry in AUDIT['entries'] for sha in entry['commits']}
        self.assertEqual(len(commits), 168)
        seen = {}
        overlaps = 0
        for entry in AUDIT['entries']:
            key = tuple(entry['commits'])
            self.assertEqual(entry['duplicate_of'], seen.get(key))
            overlaps += key in seen
            seen.setdefault(key, entry['id'])
        self.assertEqual(overlaps, 114)

    def test_history_conservation(self):
        verify_conservation(read_histories())

    def test_conservation_rejects_missing_or_wrong_component(self):
        histories = read_histories()
        histories['frontend'] = histories['frontend'].replace('<!-- legacy-entry:1 -->', '', 1)
        with self.assertRaises(AssertionError):
            verify_conservation(histories)
        histories = read_histories()
        histories['assets'] += '\n<!-- legacy-entry:1 -->\n' + AUDIT['entries'][1]['text']
        with self.assertRaises(AssertionError):
            verify_conservation(histories)

    def test_assignment_evidence(self):
        verified = {}
        for entry in AUDIT['entries']:
            sha = entry['commits'][0]
            if sha not in verified:
                verified[sha] = sorted(set(git('show', '--format=', '--name-only', sha).splitlines()) - {''})
            self.assertEqual(entry['paths'], verified[sha])
            direct = {c for c, prefix in [('backend', 'src/backend/'), ('frontend', 'src/frontend/'), ('assets', 'public/')] if any(p.startswith(prefix) for p in entry['paths'])}
            for evidence in entry['dependency_evidence']:
                path, dependency = evidence['importer'], evidence['dependency']
                content = git('show', f'{sha}:{path}')
                self.assertTrue("'" + dependency in content or '"' + dependency in content)
                before = json.loads(git('show', f'{sha}^:package.json'))['dependencies']
                after = json.loads(git('show', f'{sha}:package.json'))['dependencies']
                self.assertNotEqual(before.get(dependency), after.get(dependency))
                direct.add('backend' if path.startswith('src/backend/') else 'frontend')
            self.assertEqual(entry['components'], sorted(direct or {'backend'}))
            self.assertEqual(entry['shared_only'], not direct)

    def test_component_changelogs_are_frozen(self):
        for component, text in read_histories().items():
            original = git('show', f"{AUDIT['source_commit']}:{AUDIT['targets'][component]}")
            self.assertEqual(digest(original), AUDIT['current_sha256'][component])
            corrected = original.replace(f'{component}-v0.20.0...', 'marketdesk-v0.20.0...')
            self.assertEqual(digest(corrected), AUDIT['migrated_current_sha256'][component])
            self.assertEqual(verify_baseline(text, corrected), FROZEN_VERSION, component)
            # The frozen file is exactly what the last component release left behind.
            self.assertEqual(text, git('show', f'{COMPONENT_TAGS[component]}:{AUDIT["targets"][component]}'), component)

    def test_frozen_changelogs_reject_a_new_release(self):
        histories = read_histories()
        for component, text in histories.items():
            original = git('show', f"{AUDIT['source_commit']}:{AUDIT['targets'][component]}")
            corrected = original.replace(f'{component}-v0.20.0...', 'marketdesk-v0.20.0...')
            entry = f'## [0.22.0](https://github.com/{REPOSITORY}/compare/{component}-v0.21.1...{component}-v0.22.0) (2026-12-15)\n\n* next release\n\n'
            prepended = text.replace('# Changelog\n\n', '# Changelog\n\n' + entry, 1)
            with self.subTest(component=component):
                # Conservation alone would still pass; the frozen version must not.
                verify_conservation({**histories, component: prepended})
                self.assertNotEqual(verify_baseline(prepended, corrected), FROZEN_VERSION)

    def test_baseline_rejects_corruption_after_prepends(self):
        for component, text in read_histories().items():
            original = git('show', f"{AUDIT['source_commit']}:{AUDIT['targets'][component]}")
            corrected = original.replace(f'{component}-v0.20.0...', 'marketdesk-v0.20.0...')
            baseline = corrected.split('\n\n', 1)[1].rstrip()
            text = text.replace('# Changelog\n\n', '# Changelog\n\n## [0.99.0](https://github.com/quokkify/marketdesk/releases/tag/next) (2026-10-04)\n\n* new release\n\n', 1)
            heading = baseline.splitlines()[0]
            bullet = next(line for line in baseline.splitlines() if line.startswith('* '))
            for old, new in [(heading, ''), (heading, heading.replace('0.21.0', '0.21.9')),
                             ('2026-10-03', '2026-10-02'), (bullet, ''), (bullet, bullet + ' altered'),
                             ('marketdesk-v0.20.0', 'missing-tag'), ('/issues/', '/pull/'),
                             ('/commit/', '/commits/'), ('### ✨ Features', '### Changed')]:
                with self.subTest(component=component, corruption=old):
                    damaged = text.replace(baseline, baseline.replace(old, new, 1), 1)
                    self.assertNotEqual(damaged, text)
                    with self.assertRaises(AssertionError):
                        verify_baseline(damaged, corrected)
            with self.assertRaises(AssertionError):
                verify_baseline(text.replace(baseline, baseline + '\n\n' + baseline, 1), corrected)

    def test_inherited_corruption_and_missing_stream_fail(self):
        histories = read_histories()
        for component in histories:
            damaged = dict(histories)
            del damaged[component]
            with self.subTest(component=component), self.assertRaises(AssertionError):
                verify_conservation(damaged)
        entry = AUDIT['entries'][0]
        component = entry['components'][0]
        for old, new in [(entry['text'], ''), (entry['text'], entry['text'] + ' altered'),
                         (AUDIT['sections'][entry['section']]['heading'].replace('## ', '## Legacy ', 1), '## Legacy corrupted')]:
            damaged = dict(histories)
            damaged[component] = damaged[component].replace(old, new, 1)
            with self.subTest(corruption=old), self.assertRaises(AssertionError):
                verify_conservation(damaged)

    def test_chronology_links_and_no_fake_legacy_components(self):
        dates = [s['date'] for s in AUDIT['sections']]
        self.assertEqual(dates, sorted(dates, reverse=True))
        for text in read_histories().values():
            self.assertNotRegex(text, r'(?:backend|frontend|assets)-v0\.20\.0')
            for link in re.findall(r'\]\(([^)]+)\)', text):
                if not re.match(r'https?://|#', link):
                    component = next(c for c, value in read_histories().items() if value == text)
                    self.assertTrue(((ROOT / AUDIT['targets'][component]).parent / link).is_file(), link)
        for section in AUDIT['sections']:
            self.assertEqual(section['release_url'], 'https://github.com/quokkify/marketdesk/releases/tag/' + section['tag'])
        self.assertIn('v1.0.0', [s['tag'] for s in AUDIT['sections']])

    def test_root_changelog(self):
        verify_root_changelog((ROOT / ROOT_CHANGELOG).read_text())

    def test_root_changelog_rejects_damage(self):
        text = root_introduction((ROOT / ROOT_CHANGELOG).read_text())
        first = f'## [0.22.0](https://github.com/{REPOSITORY}/compare/v0.21.1...v0.22.0) (2026-12-16)\n\n* first release\n'
        second = f'## [0.22.1](https://github.com/{REPOSITORY}/compare/v0.22.0...v0.22.1) (2026-12-17)\n\n* second release\n'
        released = text.rstrip('\n') + '\n\n' + second + '\n' + first
        self.assertEqual(verify_root_changelog(released), ['0.22.1', '0.22.0'])
        legacy = AUDIT['entries'][0]
        for damaged in [
            text.replace('[backend](src/backend/CHANGELOG-backend.md)', 'backend', 1),
            text.replace('src/frontend/CHANGELOG-frontend.md', 'src/frontend/CHANGELOG.md', 1),
            text.replace('# Changelog\n', '# Release notes\n', 1),
            text.rstrip('\n') + '\n\n' + first + '\n' + second,
            # Out of order although every section compares with the one below it.
            text.rstrip('\n') + '\n\n' + first.replace('compare/v0.21.1', 'compare/v0.22.1') + '\n'
            + second.replace('compare/v0.22.0', 'compare/v0.21.1'),
            # In order, but the newer release does not compare with the release before it.
            text.rstrip('\n') + '\n\n' + second.replace('compare/v0.22.0', 'compare/v0.21.1') + '\n' + first,
            text.rstrip('\n') + '\n\n' + first.replace('0.22.0', '0.21.1').replace('v0.21.1...', 'v0.21.0...'),
            text.rstrip('\n') + '\n\n' + first.replace('compare/v0.21.1', 'compare/backend-v0.21.1'),
            text.rstrip('\n') + '\n\n' + first + '\n' + f'<!-- legacy-entry:{legacy["id"]} -->\n' + legacy['text'] + '\n',
        ]:
            with self.subTest(damaged=damaged[-120:]), self.assertRaises(AssertionError):
                verify_root_changelog(damaged)

    def test_damage_fixtures_ignore_published_releases(self):
        # Regression guard: fixtures built from the whole file repeated a version once the first release was written.
        introduction = root_introduction((ROOT / ROOT_CHANGELOG).read_text())
        section = f'## [0.22.0](https://github.com/{REPOSITORY}/compare/v0.21.1...v0.22.0) (2026-12-16)\n\n* first release\n'
        self.assertEqual(root_introduction(introduction + '\n' + section), introduction)
        self.assertNotRegex(introduction, r'(?m)^## ')

    def test_baseline_tag_marks_the_last_component_release(self):
        baseline = git('rev-parse', f'{BASELINE_TAG}^{{commit}}').strip()
        for tag in COMPONENT_TAGS.values():
            self.assertEqual(git('rev-parse', f'{tag}^{{commit}}').strip(), baseline, tag)


def root_introduction(text: str) -> str:
    first = re.search(r'(?m)^## ', text)
    return text[:first.start()].rstrip('\n') + '\n' if first else text


def verify_root_changelog(text: str) -> list[str]:
    """The introduction links every frozen component changelog; every section is a vX.Y.Z release after the
    baseline, newest first, each comparing with the release before it."""
    assert text.startswith('# Changelog\n\n'), 'root changelog title'
    first = re.search(r'(?m)^## ', text)
    introduction = text[:first.start()] if first else text
    for component, path in AUDIT['targets'].items():
        assert f'[{component}]({path})' in introduction, f'introduction links the {component} changelog'
        assert (ROOT / path).is_file(), path
    assert BASELINE_TAG in introduction, 'introduction names the baseline tag'
    assert '<!-- legacy-entry:' not in text, 'inherited history stays in the component changelogs'
    versions = []
    for heading in re.findall(r'(?m)^## .*$', text):
        match = ROOT_RELEASE_HEADING.fullmatch(heading)
        assert match is not None, f'root release heading: {heading}'
        versions.append((match[1], match[2]))
    numbers = [tuple(map(int, version.split('.'))) for version, _ in versions]
    assert all(new > old for new, old in zip(numbers, numbers[1:])), 'root release order'
    assert not numbers or numbers[-1] > tuple(map(int, FROZEN_VERSION.split('.'))), 'root releases follow the baseline'
    for (version, previous), (older, _) in zip(versions, versions[1:] + [(FROZEN_VERSION, None)]):
        assert previous == older, f'{version} compares with v{older}'
    return [version for version, _ in versions]


if __name__ == '__main__':
    unittest.main(argv=[sys.argv[0]], verbosity=2)
