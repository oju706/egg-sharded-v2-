import gzip
import json
import subprocess
import sys
import tempfile
import unittest
from collections import Counter
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


SCRIPT = Path(__file__).resolve().parents[1] / 'scripts' / 'sync_packs.py'
MANIFEST = 'egg_manifest.json'
SHARD = 'shards/egg_00.json.gz'


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + '\n').encode('utf-8')


def row(identifier, title, path, prompt, *, flags=0):
    return [identifier, title, path, 0, 0, flags, prompt, [], '', '', '']


def pack_files(pack_id, paths, rows, *, version='2026.12.03-merged'):
    path_counts = Counter(entry[2] for entry in rows)
    l1_counts = Counter()
    for index, path in enumerate(paths):
        l1_counts[path.split(' / ')[0]] += path_counts[index]
    compressed = gzip.compress(json_bytes(rows), mtime=0)
    manifest = {
        'schema': 'egg-sharded-v2',
        'indexVersion': 2,
        'packId': pack_id,
        'name': '示例 ' + pack_id,
        'model': '通用',
        'version': version,
        'updatedAt': '2026-12-03',
        'count': len(rows),
        'newCount': 0,
        'previewCount': 0,
        'hasPreviews': False,
        'shardSize': 3,
        'assetBaseUrl': 'https://example.invalid/cards/',
        'pathCounts': [path_counts[i] for i in range(len(paths))],
        'l1Counts': [
            {'name': name, 'count': count} for name, count in l1_counts.items()
        ],
        'uiDefaults': {'blurByDefault': True},
        'credits': {'authors': ['示例作者']},
        'audit': {'deduped': 0},
        'paths': paths,
        'shards': [{
            'file': SHARD,
            'index': 0,
            'count': len(rows),
            'bytes': len(compressed),
            'pathIndices': sorted(path_counts),
        }],
    }
    return {MANIFEST: json_bytes(manifest), SHARD: compressed}


class SyncPacksTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def put_pack(self, folder, files):
        for filename, content in files.items():
            path = self.root / folder / filename
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)

    def put_zip(self, folder, name, files, *, wrapper=''):
        path = self.root / 'inbox' / folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        with ZipFile(path, 'w', ZIP_DEFLATED) as archive:
            for filename, content in files.items():
                archive.writestr(wrapper + filename, content)
        return path

    def run_sync(self, *, ok=True):
        result = subprocess.run(
            [sys.executable, '-B', '-X', 'utf8', str(SCRIPT), '--root', str(self.root)],
            capture_output=True,
            text=True,
            encoding='utf-8',
            timeout=15,
        )
        self.assertEqual(result.returncode == 0, ok, result.stdout + result.stderr)

    def read_index(self):
        return json.loads((self.root / 'index.json').read_bytes())['packs']

    def pack_snapshot(self, folder):
        path = self.root / folder
        return {
            item.relative_to(path).as_posix(): item.read_bytes()
            for item in path.rglob('*') if item.is_file()
        }

    def test_indexes_pack_directories_without_rewriting_original_bytes(self):
        first = pack_files('first', ['测试 / 场景'], [row('a', '甲', 0, 'rain')])
        second = pack_files('second', ['测试 / 服装'], [row('b', '乙', 0, 'hat')])
        self.put_pack('suozhang', first)
        self.run_sync()
        self.assertEqual([pack['packId'] for pack in self.read_index()], ['first'])

        self.put_pack('themes/other-pack', second)
        self.run_sync()
        by_id = {pack['packId']: pack for pack in self.read_index()}
        self.assertEqual(set(by_id), {'first', 'second'})
        self.assertEqual(by_id['second'], {
            'packId': 'second',
            'name': '示例 second',
            'version': '2026.12.03-merged',
            'count': 1,
            'manifestPath': 'themes/other-pack/egg_manifest.json',
            'updatedAt': '2026-12-03',
        })
        self.assertEqual(self.pack_snapshot('suozhang'), first)
        self.assertEqual(self.pack_snapshot('themes/other-pack'), second)
        before = (self.root / 'index.json').read_bytes()
        self.run_sync()
        self.assertEqual((self.root / 'index.json').read_bytes(), before)

    def test_merge_deduplicates_and_remaps_categories(self):
        original = [row('a', '甲', 0, 'rain'), row('b', '乙', 1, 'hat')]
        self.put_pack('suozhang', pack_files('first', ['测试 / 场景', '服装'], original))
        incoming = [
            row('a', '同 ID', 0, 'fog'),
            row('different-id', ' 乙 ', 1, 'hat '),
            row('new-id', '新词条', 0, 'ink'),
        ]
        payload = pack_files('imported', ['新增 / 标签', '服装'], incoming)
        pending = self.put_zip('suozhang', 'delta.zip', payload, wrapper='export/')

        self.run_sync()

        merged = self.pack_snapshot('suozhang')
        manifest = json.loads(merged[MANIFEST])
        self.assertEqual(manifest['packId'], 'first')
        self.assertEqual(manifest['name'], '示例 first')
        self.assertEqual(manifest['credits'], {'authors': ['示例作者']})
        self.assertNotEqual(manifest['version'], '2026.12.03-merged')
        self.assertEqual(manifest['count'], 3)
        self.assertCountEqual(manifest['paths'], ['测试 / 场景', '服装', '新增 / 标签'])
        recovered = {}
        for shard in manifest['shards']:
            data = merged[shard['file']]
            records = json.loads(gzip.decompress(data))
            self.assertEqual(shard['count'], len(records))
            self.assertEqual(shard['bytes'], len(data))
            self.assertEqual(shard['pathIndices'], sorted({entry[2] for entry in records}))
            for entry in records:
                category = manifest['paths'][entry[2]]
                recovered[entry[0]] = (category, entry[:2] + entry[3:])
        self.assertEqual(recovered, {
            'a': ('测试 / 场景', original[0][:2] + original[0][3:]),
            'b': ('服装', original[1][:2] + original[1][3:]),
            'new-id': ('新增 / 标签', incoming[2][:2] + incoming[2][3:]),
        })
        self.assertEqual(self.read_index()[0]['version'], manifest['version'])
        self.assertFalse(pending.exists())

        self.put_zip('suozhang', 'duplicate.zip', payload, wrapper='export/')
        self.run_sync()
        self.assertEqual(self.pack_snapshot('suozhang'), merged)

    def test_direct_shard_replacement_refreshes_manifest_and_keeps_gzip(self):
        seed = pack_files('first', ['测试'], [row('a', '甲', 0, 'rain')])
        self.put_pack('suozhang', seed)
        self.run_sync()

        records = [row('a', '甲', 0, 'rain'), row('b', '乙', 0, 'sun', flags=1)]
        records[-1][10] = 'example.webp'
        replacement = gzip.compress(json_bytes(records), mtime=0)
        self.put_pack('suozhang', {SHARD: replacement})
        self.run_sync()

        manifest = json.loads((self.root / 'suozhang' / MANIFEST).read_bytes())
        self.assertEqual(manifest['count'], 2)
        self.assertEqual(manifest['newCount'], 1)
        self.assertEqual(manifest['previewCount'], 1)
        self.assertTrue(manifest['hasPreviews'])
        self.assertEqual(manifest['pathCounts'], [2])
        self.assertEqual(manifest['l1Counts'], [{'name': '测试', 'count': 2}])
        self.assertEqual(manifest['shards'][0]['bytes'], len(replacement))
        self.assertNotEqual(manifest['version'], '2026.12.03-merged')
        self.assertEqual((self.root / 'suozhang' / SHARD).read_bytes(), replacement)
        self.assertEqual(self.read_index()[0]['count'], 2)

    def test_character_prompts_are_used_when_the_main_prompt_is_empty(self):
        seed = row('original', '角色提示词', 0, '')
        seed[7] = ['sky', 'rain']
        duplicate = row('different-id', '角色提示词', 0, '')
        duplicate[7] = ['sky ', ' rain']
        distinct = row('different-prompts', '角色提示词', 0, '')
        distinct[7] = ['sky', 'sun']
        self.put_pack('suozhang', pack_files('first', ['测试'], [seed]))
        self.put_zip('suozhang', 'delta.zip',
                     pack_files('delta', ['测试'], [duplicate, distinct]))

        self.run_sync()

        entries = json.loads(gzip.decompress(self.pack_snapshot('suozhang')[SHARD]))
        self.assertEqual(entries, [seed, distinct])
        self.assertEqual(self.read_index()[0]['count'], 2)

    def test_new_inbox_pack_keeps_original_bytes(self):
        seed = pack_files('new-pack', ['测试'], [row('a', '甲', 0, 'rain')])
        staged = self.put_zip('new-theme', 'first.zip', seed)

        self.run_sync()

        self.assertEqual(self.pack_snapshot('new-theme'), seed)
        self.assertEqual(self.read_index()[0]['manifestPath'], 'new-theme/egg_manifest.json')
        self.assertFalse(staged.exists())

    def test_bad_archive_preserves_all_packs_index_and_inbox(self):
        seed = pack_files('first', ['测试'], [row('a', '甲', 0, 'rain')])
        self.put_pack('suozhang', seed)
        self.run_sync()
        index = (self.root / 'index.json').read_bytes()
        valid = pack_files('delta', ['测试'], [row('b', '乙', 0, 'sun')])
        good_zip = self.put_zip('suozhang', 'a-valid.zip', valid)
        bad_zip = self.put_zip('suozhang', 'z-unsafe.zip', {**valid, '../escape': b'x'})
        original_zips = {path: path.read_bytes() for path in (good_zip, bad_zip)}

        self.run_sync(ok=False)

        self.assertEqual(self.pack_snapshot('suozhang'), seed)
        self.assertEqual((self.root / 'index.json').read_bytes(), index)
        for path, data in original_zips.items():
            self.assertEqual(path.read_bytes(), data)
        self.assertFalse((self.root / 'escape').exists())


if __name__ == '__main__':
    unittest.main()
