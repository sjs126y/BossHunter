from pathlib import Path

from bosshunter.ai import scorer
from bosshunter.config import DEFAULTS, load_config, save_config


def _job() -> dict:
    return {
        "id": "test-job",
        "title": "软件测试实习生",
        "company": "示例公司",
        "salary": "150-200元/天",
        "city": "北京",
        "experience": "经验不限",
        "education": "本科",
        "recruitment_type": "campus",
        "jd": "负责功能测试、接口测试，编写测试用例并跟踪缺陷。",
    }


def test_career_preference_is_injected_into_scoring_prompt():
    config = {
        "profile": {
            "career_preference": "目前正在学习软件测试、IT 实施和运维，愿意先积累实习经验",
            "target_cities": ["北京"],
            "salary_min": 0,
            "salary_max": 0,
            "salary_ceil_ratio": 1.5,
        }
    }
    prompt = scorer._build_scoring_prompt(_job(), "候选人简历", config)

    assert "目前正在学习软件测试、IT 实施和运维" in prompt
    assert "仅代表意愿，不等于已掌握技能" in prompt
    assert "相邻岗位从宽规则" in prompt
    assert "通常按 26-38 分评价，且至少给 24 分" in prompt
    assert "不因“每周到岗天数、实习时长、薪资接受度未写明”扣硬性要求分" in prompt
    assert "一般运维、实施、技术支持、软件测试岗位涉及的 Linux、网络、数据库" in prompt
    assert "不得因没有直接同名经验触发本封顶" in prompt


def test_empty_career_preference_uses_placeholder_and_rules_stay_scoped_to_preference():
    config = {"profile": {"target_cities": ["北京"]}, "ai": {}}
    prompt = scorer._build_scoring_prompt(_job(), "候选人简历", config)

    assert "求职方向偏好（仅代表意愿，不等于已掌握技能）：未填写" in prompt
    assert "仅当候选人填写的偏好明确包含运维、实施、技术支持、软件测试等相邻方向时" in prompt


def test_career_preference_defaults_to_empty_and_survives_save(tmp_path: Path):
    config_path = tmp_path / "config.yaml"
    initial = load_config(config_path)
    assert DEFAULTS["profile"]["career_preference"] == ""
    assert initial["profile"]["career_preference"] == ""

    initial["profile"]["career_preference"] = "正在学习软件测试和 IT 实施"
    save_config(initial, config_path)
    reloaded = load_config(config_path)

    assert reloaded["profile"]["career_preference"] == "正在学习软件测试和 IT 实施"
