"""Validate egg-sharded-v2 packs, merge inbox ZIPs, and regenerate the index."""

import argparse
from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timezone
import gzip
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path, PureWindowsPath
import re
import stat
import tempfile
import unicodedata
import zipfile
import zlib


MANIFEST = "egg_manifest.json"
STATE = Path(".github/pack-shards.json")
SHARD_NAME = re.compile(r"shards/egg_[0-9]{2,}\.json\.gz")
INDEX_FIELDS = ("packId", "name", "version", "count", "updatedAt")
MAX_MANIFEST = 4 * 1024 * 1024
MAX_SHARD = 32 * 1024 * 1024
MAX_EXPANDED_PACK = 256 * 1024 * 1024
MAX_ZIP = 100 * 1024 * 1024
MAX_SHARDS = 1000


class InvalidPack(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise InvalidPack(message)


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode("utf-8")


def unique_keys(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "duplicate JSON key")
        result[key] = value
    return result


def invalid_constant(_value):
    raise InvalidPack("JSON numbers must be finite")


def decode_json(data):
    return json.loads(data, object_pairs_hook=unique_keys, parse_constant=invalid_constant)


def safe_component(name):
    return bool(
        name and not name.startswith(".") and not name.endswith((".", " "))
        and not PureWindowsPath(name).is_reserved()
        and not any(ord(character) < 32 or character in '\\/:*?"<>|' for character in name)
    )


def limited_read(stream, limit):
    data = stream.read(limit + 1)
    require(len(data) <= limit, "file exceeds the supported size")
    return data


def read_file(path, limit):
    require(not path.is_symlink() and path.is_file(), f"expected a regular file at {path.name}")
    with path.open("rb") as stream:
        return limited_read(stream, limit)


@dataclass
class Pack:
    manifest: dict
    manifest_data: bytes
    shards: dict
    rows: dict
    expanded_sizes: dict

    def fingerprint(self):
        digest = sha256()
        for name, data in sorted(self.shards.items()):
            digest.update(name.encode("ascii") + b"\0" + sha256(data).digest())
        return digest.hexdigest()


def validate_row(row, path_count):
    require(isinstance(row, list) and len(row) >= 11, "invalid positional egg record")
    require(all(isinstance(row[index], str) for index in (0, 1, 6, 8, 9, 10)), "invalid text field in egg record")
    require(all(type(row[index]) is int for index in (2, 3, 4, 5)), "invalid numeric field in egg record")
    require(0 <= row[2] < path_count and row[5] >= 0, "invalid path index or flags in egg record")
    require(isinstance(row[7], list), "invalid character prompts in egg record")
    require(bool(row[0].strip()), "missing egg record ID")


def computed_fields(pack):
    manifest = pack.manifest
    rows = [row for group in pack.rows.values() for row in group]
    path_counts = Counter(row[2] for row in rows)
    l1_counts = Counter(manifest["paths"][row[2]].split(" / ", 1)[0] for row in rows)
    previews = sum(bool(row[10]) for row in rows)
    old_descriptors = {item["file"]: item for item in manifest["shards"]}
    descriptors = []
    for index, (name, group) in enumerate(pack.rows.items()):
        descriptor = {
            **old_descriptors.get(name, {}),
            "file": name,
            "index": index,
            "count": len(group),
            "bytes": len(pack.shards[name]),
            "pathIndices": sorted({row[2] for row in group}),
        }
        if "sha256" in descriptor:
            descriptor["sha256"] = sha256(pack.shards[name]).hexdigest()
        descriptors.append(descriptor)
    return {
        "count": len(rows),
        "newCount": sum(bool(row[5] & 1) for row in rows),
        "previewCount": previews,
        "hasPreviews": previews > 0,
        "pathCounts": [path_counts[i] for i in range(len(manifest["paths"]))],
        "l1Counts": [{"name": name, "count": count} for name, count in l1_counts.items()],
        "shards": descriptors,
    }


def validate_counts(pack):
    computed = computed_fields(pack)
    for field in ("count", "newCount", "previewCount", "hasPreviews", "pathCounts"):
        actual = pack.manifest.get(field)
        require(type(actual) is type(computed[field]) and actual == computed[field], f"incorrect manifest {field}")
    original_l1 = pack.manifest.get("l1Counts")
    require(isinstance(original_l1, list), "invalid manifest l1Counts")
    require(all(isinstance(item, dict) and isinstance(item.get("name"), str) and type(item.get("count")) is int
                for item in original_l1), "invalid manifest l1Counts")
    original_l1_counts = {item["name"]: item["count"] for item in original_l1}
    derived_l1_counts = {item["name"]: item["count"] for item in computed["l1Counts"]}
    require(len(original_l1_counts) == len(original_l1) and original_l1_counts == derived_l1_counts,
            "incorrect manifest l1Counts")
    for original, derived in zip(pack.manifest["shards"], computed["shards"]):
        for field in ("index", "bytes", "count", "pathIndices"):
            actual = original.get(field)
            require(type(actual) is type(derived[field]) and actual == derived[field], f"incorrect {field} for {original['file']}")
        if "sha256" in original:
            actual = original["sha256"]
            require(isinstance(actual, str) and actual.lower() == derived["sha256"], f"incorrect sha256 for {original['file']}")


def load_pack(read, file_names):
    manifest_data = read(MANIFEST, MAX_MANIFEST)
    manifest = decode_json(manifest_data)
    require(isinstance(manifest, dict) and manifest.get("schema") == "egg-sharded-v2"
            and manifest.get("indexVersion") == 2, "expected an egg-sharded-v2 manifest")
    for field in ("packId", "name", "version", "updatedAt"):
        require(isinstance(manifest.get(field), str) and bool(manifest[field].strip()), f"invalid manifest {field}")
    shard_size = manifest.get("shardSize")
    require(type(shard_size) is int and shard_size > 0, "invalid manifest shardSize")
    paths = manifest.get("paths")
    require(isinstance(paths, list) and all(isinstance(path, str) and path.strip() for path in paths)
            and len(set(paths)) == len(paths), "invalid manifest paths")
    descriptors = manifest.get("shards")
    require(isinstance(descriptors, list) and len(descriptors) <= MAX_SHARDS, "invalid manifest shards")
    names = []
    for item in descriptors:
        name = item.get("file") if isinstance(item, dict) else None
        require(isinstance(name, str) and SHARD_NAME.fullmatch(name), "invalid shard filename in manifest")
        names.append(name)
    require(len(names) == len(set(names)) and set(names) == file_names - {MANIFEST},
            "manifest shard filenames do not match the actual shard files")

    blobs = {}
    shards = {}
    expanded_sizes = {}
    remaining = MAX_EXPANDED_PACK
    for name in names:
        blobs[name] = read(name, MAX_SHARD)
        with gzip.GzipFile(fileobj=BytesIO(blobs[name])) as stream:
            payload = limited_read(stream, min(MAX_SHARD, remaining))
        remaining -= len(payload)
        expanded_sizes[name] = len(payload)
        rows = decode_json(payload)
        require(isinstance(rows, list) and 0 < len(rows) <= shard_size, f"invalid record count in {name}")
        for row in rows:
            validate_row(row, len(paths))
        shards[name] = rows
    return Pack(manifest, manifest_data, blobs, shards, expanded_sizes)


def load_directory(directory):
    shard_dir = directory / "shards"
    require(not shard_dir.is_symlink() and (not shard_dir.exists() or shard_dir.is_dir()), "expected a regular shards directory")
    names = {MANIFEST}
    for candidate in shard_dir.rglob("*.json.gz"):
        require(not candidate.is_symlink() and candidate.is_file(), "expected a regular shard file")
        names.add(candidate.relative_to(directory).as_posix())
    return load_pack(lambda name, limit: read_file(directory / name, limit), names)


def load_zip(path):
    require(not path.is_symlink() and path.is_file(), "expected a regular inbox ZIP")
    require(path.stat().st_size <= MAX_ZIP, "inbox ZIP exceeds the supported size")
    with zipfile.ZipFile(path) as archive:
        members = archive.infolist()
        require(len(members) <= MAX_SHARDS + 4, "too many ZIP entries")
        files = {}
        directories = set()
        total_size = 0
        for member in members:
            name = member.orig_filename.rstrip("/")
            require(all(safe_component(part) for part in name.split("/")), "unsafe ZIP path")
            require(name not in files and name not in directories, "duplicate ZIP entry")
            mode = stat.S_IFMT(member.external_attr >> 16)
            valid_mode = stat.S_IFDIR if member.is_dir() else stat.S_IFREG
            require(mode in (0, valid_mode) and not member.flag_bits & 1, "unsafe ZIP entry type")
            if member.is_dir():
                directories.add(name)
            else:
                files[name] = member
                total_size += member.file_size
        require(total_size <= MAX_ZIP, "uncompressed ZIP exceeds the supported size")

        manifests = [name for name in files if name.split("/")[-1] == MANIFEST]
        require(len(manifests) == 1 and manifests[0].count("/") <= 1, "expected one manifest at ZIP root or under one folder")
        prefix = manifests[0].removesuffix(MANIFEST)
        allowed_dirs = {prefix + "shards"}
        if prefix:
            allowed_dirs.add(prefix.rstrip("/"))
        require(directories <= allowed_dirs and all(name.startswith(prefix) for name in files), "unexpected ZIP path")
        files = {name.removeprefix(prefix): member for name, member in files.items()}

        def read(name, limit):
            member = files[name]
            require(member.file_size <= limit, "ZIP entry exceeds the supported size")
            with archive.open(member) as stream:
                return limited_read(stream, limit)

        pack = load_pack(read, set(files))
        validate_counts(pack)
        return pack


def with_revision(pack, today):
    manifest = {**pack.manifest, **computed_fields(pack)}
    manifest["version"] = f"{today.replace('-', '.')}-{pack.fingerprint()[:16]}"
    manifest["updatedAt"] = today
    return Pack(manifest, json_bytes(manifest), pack.shards, pack.rows, pack.expanded_sizes)


def dedup_key(row):
    title, prompt = (unicodedata.normalize("NFC", row[i].strip()) for i in (1, 6))
    if not title:
        return None
    if prompt:
        return title, prompt
    if all(isinstance(slot, str) for slot in row[7]):
        character_prompts = tuple(unicodedata.normalize("NFC", slot.strip()) for slot in row[7])
        if any(character_prompts):
            return title, character_prompts
    return None


def merge_pack(old, new, today):
    seen_ids = set()
    seen_keys = set()

    def keep(row):
        key = dedup_key(row)
        if row[0] in seen_ids or key in seen_keys:
            return False
        seen_ids.add(row[0])
        if key is not None:
            seen_keys.add(key)
        return True

    old_rows = [row for group in old.rows.values() for row in group if keep(row)]
    added_rows = [row for group in new.rows.values() for row in group if keep(row)]
    old_count = sum(map(len, old.rows.values()))
    if not added_rows and len(old_rows) == old_count:
        return old

    manifest = dict(old.manifest)
    paths = list(manifest["paths"])
    indices = {path: index for index, path in enumerate(paths)}
    for row in added_rows:
        path = new.manifest["paths"][row[2]]
        if path not in indices:
            indices[path] = len(paths)
            paths.append(path)
        record = list(row)
        record[2] = indices[path]
        old_rows.append(record)

    # A pack has one preview base. Absolute preview references need no base.
    if added_rows:
        old_base = old.manifest.get("assetBaseUrl", "")
        new_base = new.manifest.get("assetBaseUrl", "")
        relative = re.compile(r"^(?!https?://).+", re.IGNORECASE)
        old_uses_base = any(relative.match(row[10]) for group in old.rows.values() for row in group)
        new_uses_base = any(relative.match(row[10]) for row in added_rows)
        require(old_base == new_base or not (old_uses_base and new_uses_base), "relative previews use incompatible asset base URLs")
        if new_uses_base and not old_uses_base:
            manifest["assetBaseUrl"] = new_base

        credits = old.manifest.get("credits")
        incoming_credits = new.manifest.get("credits")
        if isinstance(incoming_credits, dict):
            credits = dict(credits) if isinstance(credits, dict) else {}
            for field, value in incoming_credits.items():
                if field not in credits:
                    credits[field] = value
                elif field in ("authors", "contributors") and isinstance(credits[field], list) and isinstance(value, list):
                    credits[field] = credits[field] + [name for name in value if name not in credits[field]]
            manifest["credits"] = credits

    shard_size = manifest["shardSize"]
    require((len(old_rows) + shard_size - 1) // shard_size <= MAX_SHARDS, "merged pack has too many shards")
    manifest["paths"] = paths
    blobs = {}
    shards = {}
    expanded_sizes = {}
    for index, offset in enumerate(range(0, len(old_rows), shard_size)):
        name = f"shards/egg_{index:02}.json.gz"
        rows = old_rows[offset:offset + shard_size]
        if old.rows.get(name) == rows:
            data = old.shards[name]
            expanded_sizes[name] = old.expanded_sizes[name]
        else:
            payload = json.dumps(rows, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
            require(len(payload) <= MAX_SHARD, "merged shard exceeds the supported size")
            data = gzip.compress(payload, compresslevel=6, mtime=0)
            expanded_sizes[name] = len(payload)
        blobs[name] = data
        shards[name] = rows
    require(sum(expanded_sizes.values()) <= MAX_EXPANDED_PACK, "merged pack exceeds the supported size")
    return with_revision(Pack(manifest, b"", blobs, shards, expanded_sizes), today)


def find_packs(root):
    for directory, subdirs, files in os.walk(root):
        directory = Path(directory)
        subdirs[:] = sorted(name for name in subdirs if not name.startswith(".")
                            and not (directory / name).is_symlink()
                            and (directory != root or name.casefold() != "inbox"))
        if directory != root and MANIFEST in files:
            yield directory


def inbox_files(root):
    inbox = root / "inbox"
    require(not inbox.is_symlink(), "inbox must be a regular directory")
    if not inbox.exists():
        return
    require(inbox.is_dir(), "inbox must be a directory")
    for directory in sorted(inbox.iterdir()):
        require(not directory.is_symlink(), "inbox must not contain symbolic links")
        if not directory.is_dir():
            continue
        for path in sorted(directory.iterdir()):
            if path.suffix.lower() == ".zip":
                name = directory.name
                require(safe_component(name) and name.casefold() not in {"inbox", "scripts", "tests"}, "invalid inbox pack name")
                yield root / name, path


def load_in_context(operation, path, relative_path):
    try:
        return operation(path)
    except (OSError, EOFError, ValueError, RuntimeError, NotImplementedError, zipfile.BadZipFile, zlib.error) as error:
        raise InvalidPack(f"{relative_path}: {error}") from error


def build_plan(root):
    state_path = root / STATE
    require(not state_path.parent.is_symlink() and not state_path.is_symlink(), "unsafe pack state path")
    previous = decode_json(read_file(state_path, MAX_MANIFEST)) if state_path.exists() else {}
    require(isinstance(previous, dict), "invalid pack state")
    today = datetime.now(timezone.utc).date().isoformat()
    originals = {}
    packs = {}
    for directory in find_packs(root):
        manifest_path = (directory / MANIFEST).relative_to(root).as_posix()
        original = load_in_context(load_directory, directory, manifest_path)
        originals[directory] = original
        fingerprint = original.fingerprint()
        if manifest_path in previous and previous[manifest_path] != fingerprint:
            packs[directory] = with_revision(original, today)
        else:
            load_in_context(validate_counts, original, manifest_path)
            packs[directory] = original

    consumed = []
    for directory, archive in inbox_files(root):
        name = archive.relative_to(root).as_posix()
        incoming = load_in_context(load_zip, archive, name)
        if directory in packs:
            packs[directory] = load_in_context(lambda pack: merge_pack(packs[directory], pack, today), incoming, name)
        else:
            require(not directory.is_symlink() and (not directory.exists() or
                    (directory.is_dir() and not any(directory.iterdir()))), f"inbox destination already exists without a pack: {directory.name}")
            packs[directory] = incoming
        consumed.append(archive)

    index = []
    state = {}
    writes = {}
    remove = list(consumed)
    pack_ids = set()
    for directory, pack in sorted(packs.items()):
        original = originals.get(directory)
        manifest_path = (directory / MANIFEST).relative_to(root).as_posix()
        pack_id = pack.manifest["packId"]
        require(pack_id not in pack_ids, f"duplicate packId at {manifest_path}")
        pack_ids.add(pack_id)
        index.append({**{key: pack.manifest[key] for key in INDEX_FIELDS}, "manifestPath": manifest_path})
        state[manifest_path] = pack.fingerprint()
        if original is None or original.manifest_data != pack.manifest_data:
            writes[directory / MANIFEST] = pack.manifest_data
        for name, data in pack.shards.items():
            if original is None or original.shards.get(name) != data:
                writes[directory / name] = data
        if original is not None:
            remove.extend(directory / name for name in original.shards.keys() - pack.shards.keys())

    for path, data in ((root / "index.json", json_bytes({"packs": index})), (state_path, json_bytes(state))):
        require(not path.is_symlink() and (not path.exists() or path.is_file()), f"unsafe output path: {path.name}")
        if not path.is_file() or path.read_bytes() != data:
            writes[path] = data
    return writes, remove, len(packs), len(consumed)


def apply_plan(root, writes, remove):
    # Stage every output before modifying the working tree. The workflow publishes
    # the complete plan in a single Git commit only after this step succeeds.
    with tempfile.TemporaryDirectory(prefix=".pack-sync-", dir=root) as stage:
        staged = []
        for index, (destination, data) in enumerate(writes.items()):
            source = Path(stage) / str(index)
            source.write_bytes(data)
            staged.append((source, destination))
        for source, destination in staged:
            destination.parent.mkdir(parents=True, exist_ok=True)
            source.replace(destination)
        for path in remove:
            path.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    root = parser.parse_args().root.resolve()
    try:
        writes, remove, pack_count, archive_count = build_plan(root)
        if writes or remove:
            apply_plan(root, writes, remove)
    except (OSError, ValueError) as error:
        parser.exit(1, f"Pack sync failed: {error}\n")
    print(f"Indexed {pack_count} pack(s), consumed {archive_count} inbox ZIP(s).")


if __name__ == "__main__":
    main()
