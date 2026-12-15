from unittest.mock import patch

import pytest

from bosshunter.ai import scorer
from bosshunter.ai.credentials import AIRequestError, normalize_ai_error


def test_httpx2_connection_error_chain_is_classified_as_network():
    class RemoteProtocolError(Exception):
        pass

    RemoteProtocolError.__module__ = 'httpx2'
    try:
        try:
            raise RemoteProtocolError('Server disconnected without sending a response.')
        except Exception as inner:
            raise RuntimeError('Connection to opencode.ai failed') from inner
    except Exception as outer:
        error = normalize_ai_error(outer)
    assert error.kind == 'network'
    assert error.user_message == 'AI 服务连接失败或超时'


def test_transient_network_failures_are_retried_then_succeed():
    calls = []

    def fake_call(prompt, config, max_tokens=None):
        calls.append(1)
        if len(calls) < 3:
            raise AIRequestError('network', 'AI 服务连接失败或超时')
        return 'ok'

    with patch.object(scorer, '_call_claude', side_effect=fake_call), patch.object(scorer.time, 'sleep') as sleep:
        assert scorer._call_scoring_ai('prompt', {}) == 'ok'
    assert len(calls) == 3
    assert sleep.call_count == 2


def test_persistent_failure_raises_after_retries():
    calls = []

    def fake_call(prompt, config, max_tokens=None):
        calls.append(1)
        raise AIRequestError('request_failed', 'AI 服务请求失败')

    with patch.object(scorer, '_call_claude', side_effect=fake_call), patch.object(scorer.time, 'sleep'):
        with pytest.raises(AIRequestError) as exc_info:
            scorer._call_scoring_ai('prompt', {})
    assert exc_info.value.kind == 'request_failed'
    assert len(calls) == 3


def test_non_transient_errors_are_not_retried():
    calls = []

    def fake_call(prompt, config, max_tokens=None):
        calls.append(1)
        raise AIRequestError('auth', 'AI API Key 无效或当前模型没有访问权限', 401)

    with patch.object(scorer, '_call_claude', side_effect=fake_call):
        with pytest.raises(AIRequestError) as exc_info:
            scorer._call_scoring_ai('prompt', {})
    assert exc_info.value.kind == 'auth'
    assert len(calls) == 1
