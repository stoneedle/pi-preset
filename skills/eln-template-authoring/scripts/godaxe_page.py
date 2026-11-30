"""Inspect GodAxe designer JSON or compare a planned PageInfo with its readback.

Offline only. A match proves draft identity/tree equality, not runtime behavior.
"""

import argparse
import json
from collections import Counter
from pathlib import Path
import sys


def load(path):
    value = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(value, dict):
        raise ValueError(f"{path}: expected a JSON object")
    if "success" in value:
        if value["success"] is not True:
            raise ValueError(f"{path}: unsuccessful service response")
        value = value.get("data")
    elif "code" in value and "data" in value:
        if str(value["code"]) not in {"200", "10000"}:
            raise ValueError(f"{path}: unsuccessful platform response")
        value = value["data"]
    if not isinstance(value, dict):
        raise ValueError(f"{path}: response data is not an object")
    if value.get("name") == "Base.WebPage":
        page, tree = None, value
    else:
        page = value
        if not isinstance(page.get("id"), str) or not page["id"]:
            raise ValueError(f"{path}: PageInfo.id must be a nonempty string")
        tree = page.get("data")
        if isinstance(tree, str):
            tree = json.loads(tree)
    if not isinstance(tree, dict) or tree.get("name") != "Base.WebPage":
        raise ValueError(f"{path}: expected a Base.WebPage designer tree")
    if not isinstance(tree.get("slots"), dict) or not isinstance(tree["slots"].get("default"), list):
        raise ValueError(f"{path}: expected slots.default component array")
    return page, tree


def pointer(parent, key):
    return parent + "/" + str(key).replace("~", "~0").replace("/", "~1")


def differences(left, right, at=""):
    if type(left) is not type(right):
        if type(left) in (int, float) and type(right) in (int, float) and left == right:
            return
        yield at or "/"
    elif isinstance(left, dict):
        for key in sorted(left.keys() | right.keys()):
            if key not in left or key not in right:
                yield pointer(at, key)
            else:
                yield from differences(left[key], right[key], pointer(at, key))
    elif isinstance(left, list):
        if len(left) != len(right):
            yield (at or "/") + " (array length)"
        for index, (a, b) in enumerate(zip(left, right)):
            yield from differences(a, b, pointer(at, index))
    elif left != right:
        yield at or "/"


def nodes(node, at="", parent=None):
    if not isinstance(node, dict):
        raise ValueError(f"{at or '/'}: component is not an object")
    yield node, at or "/", parent
    slots = node.get("slots", {})
    if not isinstance(slots, dict):
        raise ValueError(f"{at or '/'}: slots is not an object")
    for slot, children in slots.items():
        if not isinstance(children, list):
            raise ValueError(f"{at or '/'}: slot {slot} is not an array")
        for index, child in enumerate(children):
            yield from nodes(child, pointer(pointer(pointer(at, "slots"), slot), index), node.get("instanceKey"))


def column_leaves(columns):
    for column in columns:
        if column.get("children"):
            yield from column_leaves(column["children"])
        else:
            yield column


def inspect(path):
    page, tree = load(path)
    items, warnings = [], []
    keys = Counter()
    for node, at, parent in nodes(tree):
        key = node.get("instanceKey")
        if key:
            keys[key] += 1
        else:
            warnings.append(f"{at}: missing instanceKey")
        if parent is not None and node.get("parentInstanceKey") != parent:
            warnings.append(f"{at}: parentInstanceKey differs from containing node")
        props = node.get("props", {})
        item = {"path": at, "key": key, "type": node.get("name"),
                "label": node.get("label"), "dataName": props.get("customName"),
                "indicatorId": props.get("indicatorId"), "formula": props.get("formula"),
                "props": sorted(props)}
        if isinstance(props.get("columnDefs"), list):
            item["columns"] = [{"id": c.get("id"), "label": c.get("colField"),
                                "binding": c.get("indicator", {}).get("indicatorId"),
                                "dataType": c.get("cellDataType", {}).get("dataType"),
                                "formula": c.get("cellDataType", {}).get("formula"),
                                "width": c.get("colWidth", {}).get("colWidthVal"),
                                "primaryKey": c.get("primaryKey", False)}
                               for c in column_leaves(props["columnDefs"])]
            item["seedRows"] = len(props.get("rowData", []))
        items.append(item)
    warnings.extend(f"duplicate instanceKey: {key}" for key, count in keys.items() if count > 1)
    return {"scope": "designer structure inventory; no runtime or formula validation",
            "id": page["id"] if page else None, "rootType": tree["name"],
            "components": items, "warnings": warnings}


def compare(planned, readback, metadata):
    before, expected = load(planned)
    after, actual = load(readback)
    if before is None or after is None:
        raise ValueError("compare requires two PageInfo objects, not bare trees")
    paths = []
    if before["id"] != after["id"]:
        paths.append("/id")
    # Server timestamps/version bookkeeping are not implicitly equated.
    for field in metadata:
        if field not in before or field not in after:
            raise ValueError(f"metadata field {field!r} missing in one document")
        paths.extend(differences(before[field], after[field], pointer("", field)))
    for at in differences(expected, actual, "/data"):
        paths.append(at)
        if len(paths) >= 26:
            break
    return {"match": not paths, "id": before["id"], "differences": paths[:25],
            "differencesTruncated": len(paths) > 25, "checkedMetadata": metadata,
            "scope": "PageInfo.id and parsed designer tree; selected metadata only"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    inv = commands.add_parser("inspect", help="list component paths, properties and dynamic-table columns")
    inv.add_argument("file", type=Path)
    cmp = commands.add_parser("compare", help="compare identity and full parsed designer tree")
    cmp.add_argument("planned", type=Path)
    cmp.add_argument("readback", type=Path)
    cmp.add_argument("--metadata", nargs="+", default=[], help="also compare these PageInfo fields")
    args = parser.parse_args()
    try:
        result = inspect(args.file) if args.command == "inspect" else compare(args.planned, args.readback, args.metadata)
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as error:
        parser.exit(2, f"Cannot process draft: {error}\n")
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if args.command == "compare" and not result["match"]:
        raise SystemExit(1)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
