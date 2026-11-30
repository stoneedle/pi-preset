#!/usr/bin/env python3
"""Install command rules for this skill into the current Hussar repository."""
import argparse
import json
from pathlib import Path

from lifecycle import Blocked
from local_runtime import project_root


def render_rules():
    skill = Path(__file__).resolve().parents[1]
    template = (skill / 'assets/local-dev.rules').read_text(encoding='utf-8')
    return template.replace('"__SKILL_DIR__"', json.dumps(skill.as_posix(), ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    try:
        project = project_root(Path.cwd())
    except Blocked as error:
        parser.error(str(error))
    destination = project / '.codex/rules/hussar-success-notice.rules'
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(render_rules(), encoding='utf-8')
    print(json.dumps({'status': 'installed', 'rules_file': str(destination)}))


if __name__ == '__main__':
    main()
