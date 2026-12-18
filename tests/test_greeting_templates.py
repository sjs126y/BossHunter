from unittest.mock import patch

from bosshunter.ai import greeter
from bosshunter.ai.credentials import AIRequestError
from bosshunter.db import get_db, insert_job, update_job_status

TEMPLATES = [
    {'label': 'java后端', 'description': '以 Java / Spring 后端开发为主的岗位', 'greeting': 'JAVA 招呼语'},
    {'label': 'agent', 'description': '以 AI Agent / 大模型应用开发为主的岗位', 'greeting': 'AGENT 招呼语'},
]


def make_db(path):
    db = get_db(path)
    for job_id, title in [('j1', 'Java后端开发实习生'), ('j2', 'AI Agent开发实习生')]:
        insert_job(db, {'id': job_id, 'title': title, 'company': '示例公司', 'salary': '15-25K', 'jd': title})
        update_job_status(db, job_id, 'approved')
    return db


def base_config(**profile):
    cfg = {
        'profile': {
            'ai_greeting_enabled': False,
            'fixed_greeting': '',
            'greeting_templates': TEMPLATES,
        },
        'ai': {},
        '_workbench_regenerate': True,
    }
    cfg['profile'].update(profile)
    return cfg


def test_ai_label_selection(tmp_path):
    db = make_db(tmp_path / 'jobs.db')
    replies = {
        'Java后端开发实习生': '```json\n{"label": "java后端"}\n```',
        'AI Agent开发实习生': '{"label":"agent"}',
    }
    calls = []

    def fake_call(prompt, config, max_tokens=None, *, purpose='greeting'):
        calls.append(purpose)
        assert purpose == 'greeting_tag'
        assert max_tokens == 1024
        assert '以 Java / Spring 后端开发为主的岗位' in prompt
        for title, reply in replies.items():
            if title in prompt:
                return reply
        raise AssertionError('prompt missing job title')

    cfg = base_config(fixed_greeting='兜底招呼语')
    with patch.object(greeter, '_call_claude', side_effect=fake_call):
        count = greeter.generate_greetings(cfg, ['j1', 'j2'], tmp_path / 'jobs.db')
    assert count == 2
    assert calls == ['greeting_tag', 'greeting_tag']
    rows = {r['id']: dict(r) for r in db.execute("SELECT * FROM jobs WHERE id IN ('j1','j2')")}
    assert rows['j1']['greeting'] == 'JAVA 招呼语'
    assert rows['j2']['greeting'] == 'AGENT 招呼语'
    assert rows['j1']['status'] == rows['j2']['status'] == 'ready'
    details = [r['detail'] for r in db.execute("SELECT detail FROM history WHERE action='greeting_tag'")]
    assert any('java后端' in detail for detail in details)
    assert any('agent' in detail for detail in details)
    db.close()


def test_other_uses_fixed_fallback(tmp_path):
    db = make_db(tmp_path / 'jobs.db')
    cfg = base_config(fixed_greeting='兜底招呼语')
    with patch.object(greeter, '_call_claude', return_value='{"label":"other"}') as ai:
        count = greeter.generate_greetings(cfg, ['j1'], tmp_path / 'jobs.db')
    assert ai.call_count == 1
    assert count == 1
    assert db.execute("SELECT greeting FROM jobs WHERE id='j1'").fetchone()[0] == '兜底招呼语'
    db.close()


def test_ai_error_falls_back_without_crashing_batch(tmp_path):
    db = make_db(tmp_path / 'jobs.db')
    cfg = base_config(fixed_greeting='兜底招呼语')
    with patch.object(greeter, '_call_claude', side_effect=AIRequestError('auth', '鉴权失败', 401)) as ai:
        count = greeter.generate_greetings(cfg, ['j1', 'j2'], tmp_path / 'jobs.db')
    assert ai.call_count == 1
    assert count == 2
    greetings = [r[0] for r in db.execute("SELECT greeting FROM jobs WHERE id IN ('j1','j2') ORDER BY id")]
    assert greetings == ['兜底招呼语', '兜底招呼语']
    db.close()


def test_validation_and_first_template_fallback(tmp_path):
    assert greeter.greeting_config_error(base_config()) == ''
    assert greeter.greeting_config_error({'profile': {'ai_greeting_enabled': False, 'fixed_greeting': ''}}) != ''
    assert '重复' in greeter.greeting_config_error(base_config(greeting_templates=[TEMPLATES[0], TEMPLATES[0]]))
    assert '判定说明' in greeter.greeting_config_error(
        base_config(greeting_templates=[{'label': 'x', 'description': '', 'greeting': 'y'}])
    )
    assert '不能超过300字' in greeter.greeting_config_error(
        base_config(greeting_templates=[{'label': 'x', 'description': 'd', 'greeting': '字' * 301}])
    )
    db = make_db(tmp_path / 'jobs.db')
    cfg = base_config()
    with patch.object(greeter, '_call_claude', return_value='{"label":"other"}'):
        count = greeter.generate_greetings(cfg, ['j1'], tmp_path / 'jobs.db')
    assert count == 1
    assert db.execute("SELECT greeting FROM jobs WHERE id='j1'").fetchone()[0] == 'JAVA 招呼语'
    db.close()


def test_label_response_parsing_is_forgiving():
    templates = [{'label': 'java后端', 'description': 'd', 'greeting': 'g'}]
    assert greeter._parse_job_tag_response('{"label":"java 后端"}', templates) == 'java后端'
    assert greeter._parse_job_tag_response('```json\n{"label": "other"}\n```', templates) == 'other'
    assert greeter._parse_job_tag_response('{"label":"unknown"}', templates) is None
    assert greeter._parse_job_tag_response('', templates) is None


def test_job_tag_prompt_prefers_closest_software_label_before_other():
    prompt = greeter.JOB_TAG_PROMPT
    assert "同时符合多个标签时" in prompt
    assert "Golang/Python 后端开发" in prompt
    assert "只要核心工作是写代码" in prompt
    assert "纯销售、纯行政、纯设计、非技术运营" in prompt
