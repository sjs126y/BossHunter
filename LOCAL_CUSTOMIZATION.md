# 本地定制与维护记录（给下一个 AI / 维护者）

> 本项目是 [shengjidaguai-china/BossHunter](https://github.com/shengjidaguai-china/BossHunter) 的本地定制版。
> 工作目录：`D:\Develop\BossHunter`（`pip install -e .` 可编辑安装，运行 `.venv` 内的 Python）。
> 最后一次核对上游：2026-12-15，上游 `main` = `c6e2301`（v2.4.0），本地基线相同，无未合并的上游更新。

## 1. Git 结构

- 远端 `upstream`：官方仓库 `https://github.com/shengjidaguai-china/BossHunter.git`（只读拉取，不直接改）。
- 分支 `main`：跟随 `upstream/main`，不要在这里写本地改动。
- 分支 `local/custom`：长期维护分支，所有本地改动都在这个分支的提交里。
- 远端 `origin`：个人 fork `https://github.com/sjs126y/BossHunter.git`，用于推送 `local/custom` 做云端备份；上游更新仍从 `upstream` 拉取。日常本地修改并提交后执行 `git push origin local/custom` 即可备份到 GitHub。
- 工作区里的 `D:\Develop\BossHunter-pr` 是 2026-12-15 准备上游 PR 时的临时克隆，已过时，不要在那里改代码（可删除）。

当前 `local/custom` 提交（基于 `c6e2301`）：

| 提交 | 内容 | 主要文件 |
|---|---|---|
| `feat: 支持按 AI 判定标签选择固定招呼语` | 分岗位固定招呼语 + AI 标签分类 + UI 编辑 | `ai/greeter.py`、`config.py`、`web/config_schema.json`、`web/server.py`、`web/frontend/src/pages/ConfigPage.tsx`、`web/frontend/src/components/config/GreetingTemplatesEditor.tsx`、`tests/test_greeting_templates.py` |
| `fix: 兼容 OpenCode Go 请求头与新版 Anthropic SDK` | OpenCode Go 必需请求头；代理环境下按 SDK 选择 httpx2/httpx 客户端 | `ai/credentials.py`、`tests/test_ai_credentials.py` |
| `fix: 评分遇到临时 AI 断连自动重试` | 识别 httpx2/httpcore2 网络异常；评分临时断连自动重试 3 次 | `ai/credentials.py`、`ai/scorer.py`、`tests/test_scoring_retry.py` |

## 2. 本地定制功能说明

### 2.1 分岗位固定招呼语（AI 判定标签）

- 相关配置在 `profile.greeting_templates`：列表，每项 `{label, description, greeting}`；`description` 是给 AI 看的分类标准，`greeting` 是命中后原样发送的文案（≤300 字）。
- **只在 `profile.ai_greeting_enabled: false` 时启用**；开启 AI 招呼语时仍走原逻辑，不受该功能影响。
- 生成招呼语时，`greeter._classify_job_tag` 调用配置的 AI，输入岗位标题、公司、JD 摘要（前 2000 字）和所有标签说明，返回 JSON `{"label": "标签名或 other"}`；标签名匹配忽略大小写和空格。
- 匹配到标签 → 使用对应 `greeting`；AI 返回 `other`/无法识别 → 使用 `fixed_greeting`；`fixed_greeting` 为空 → 使用第一个标签的招呼语。
- AI 调用抛出 `AIRequestError`（鉴权、网络等）时，本轮剩余岗位改用兜底招呼语，不会中断批次；结果写入 `history` 表 `action='greeting_tag'`，并在日志打印「AI 判定标签：xxx」。
- 配置页（关闭 AI 生成招呼语后）出现「分岗位招呼语（AI 自动判定标签）」编辑区，可增删标签；前后端都会校验：标签非空、≤40 字、不重复，判定说明非空、≤500 字，招呼语非空、≤300 字。
- `server.py` 的 `_refresh_greeting_settings` 白名单已包含 `greeting_templates`，长驻监测任务会读取新配置。
- 当前 `config.yaml` 里的两个标签（`java后端`、`agent`）与文案是个人配置，不在 git 跟踪范围内；用户要求 Java 后端招呼语**不要提“实习经历”**（本人就是来找实习的）。

### 2.2 OpenCode Go 与 Anthropic SDK 兼容

- 当前使用的 AI 服务是 **OpenCode Go**（套餐 key 在 `.config.credentials.yaml` 的 `ai.api_key`，不提交到 git）。
- `ai.base_url` 必须带 `/inference/go`：`https://opencode.ai/inference/go`；`/inference` 是按量付费入口，余额为空。
- OpenCode Go 要求每次请求带 `x-opencode-session` 请求头，否则返回 400 `MissingSessionID`。`credentials.build_anthropic_client_kwargs` 在 `base_url` 含 `opencode.ai` 时自动生成 `ses_<uuid>` 放入 `default_headers`。
- `.venv` 里 `anthropic 2.20.0` 的客户端基于 `httpx2`，旧代码在检测到代理环境变量时传 `httpx.Client` 会报类型错误。现在会根据实际 SDK 内部使用的模块选择 `httpx2.Client` 或 `httpx.Client`，`trust_env=False` 语义不变。对应测试 `tests/test_ai_credentials.py` 已兼容两种 SDK。
- 模型名用 `deepseek-v4.1-flash`（不要用带 `[1M]` 的写法）。
- 用户现在走的是 OpenCode Go；官方 DeepSeek API 的 `deepseek-flash` 已切到 V4.1-Flash-1214，但 OpenCode Go 实际提供哪个版本由中转侧决定。

### 2.3 评分 AI 断连重试

- 现象：OpenCode Go/代理链路在连续评分约 8～12 次后会偶发 `Server disconnected without sending a response`（`httpx2.RemoteProtocolError`），导致整批评分暂停。
- `credentials.normalize_ai_error` 现在会沿异常 `__cause__/__context__` 链识别 `httpx2`、`httpcore2`、`APIConnectionError`、`APITimeoutError` 等，归类为 `network`（“AI 服务连接失败或超时”）。
- `scorer._call_scoring_ai` 对 `network` / `request_failed` 自动重试，共 3 次尝试（失败后间隔 2s、4s），重试过程响应 `_workbench_stop_event` 停止信号；仍失败才像原来一样暂停整批并保留剩余清单。其他错误（鉴权、额度、限流、上下文超限等）不重试。
- 网页「重新评分 / 继续评分」可以从 `scoring_runs` 保存的剩余岗位继续。

## 3. 不提交到 git 的本地文件

`.gitignore` 已忽略，更新代码时它们**不会受影响**，也不应该被 `git add -f`：

- `config.yaml`（个人搜索/评分/招呼语配置）、`.config.credentials.yaml`（AI key）
- `data/`（`bosshunter.db`、简历、数据）
- `.venv/`、`src/bosshunter/web/frontend/node_modules/`、`src/bosshunter/web/frontend/dist/`
- 本地工作区里的 `_bosshunter-pre-git-backup/`、`_bosshunter-config-backup/` 等备份不属于仓库。

## 4. 上游更新操作步骤

1. 如正在运行，先停掉 BossHunter 本地服务：结束命令行包含 `bosshunter.main` 和 `web` 的 `python.exe` 进程（只匹配 python 进程，避免误杀 shell）。
2. 拉取上游并合并（不要动 `config.yaml` 和 `data/`）：
   ```bash
   git fetch upstream
   git switch local/custom
   git merge upstream/main
   ```
   如果不想保留合并提交也可以用 `git rebase upstream/main`（之后如推过远端需 `--force-with-lease`）。
3. 冲突重点检查文件：
   - `src/bosshunter/ai/greeter.py`（`JOB_TAG_PROMPT`、`_parse_greeting_templates`、`greeting_config_error`、`generate_greetings` 的固定招呼语分支）
   - `src/bosshunter/ai/credentials.py`（OpenCode 请求头、httpx2 客户端选择、`normalize_ai_error` 异常链识别）
   - `src/bosshunter/ai/scorer.py`（`_call_scoring_ai` 及评分调用点）
   - `src/bosshunter/config.py`、`src/bosshunter/web/config_schema.json`、`src/bosshunter/web/server.py`
   - `src/bosshunter/web/frontend/src/pages/ConfigPage.tsx` 与 `components/config/GreetingTemplatesEditor.tsx`
   - 三个测试文件：`tests/test_greeting_templates.py`、`tests/test_scoring_retry.py`、`tests/test_ai_credentials.py`
4. 合并后验证（见第 5 节），尤其确认：
   - `config.yaml` 里 `greeting_templates` 和 `ai_greeting_enabled: false` 仍然被前端/后端接受；
   - `ai.base_url` 仍是带 `/go` 的地址，`bosshunter ai-status` 通过。
5. 重启服务（见第 6 节），打开 `http://127.0.0.1:8686` 刷新页面，确认配置页和运行正常。
6. 可选：更新前用 `git tag backup/local-custom-YYYYMMDD` 打个备份标签；更新后如果上游已经合并了某项本地功能，可以用 `git revert <本地提交>` 去掉本地重复实现。
7. 合并并验证通过后，把更新后的本地分支推送到个人 fork：`git push origin local/custom`。

## 5. 验证清单

在 `D:\Develop\BossHunter` 下：

```bash
# 语法检查
.venv/Scripts/python.exe -m py_compile src/bosshunter/ai/greeter.py src/bosshunter/ai/credentials.py src/bosshunter/ai/scorer.py src/bosshunter/config.py src/bosshunter/web/server.py

# Python 单测（.venv 默认没有 pytest，可临时安装：.venv/Scripts/python.exe -m pip install pytest -i https://pypi.tuna.tsinghua.edu.cn/simple）
.venv/Scripts/python.exe -m pytest tests/test_greeting_templates.py tests/test_scoring_retry.py tests/test_fixed_greeting.py tests/test_greeting_preference.py tests/test_ai_token_resilience.py tests/test_ai_credentials.py -q

# 前端构建（改过前端必须重新构建；dist 不进 git）
cd src/bosshunter/web/frontend
npm run build
cd ../../../..
```

（2026-12-15 上次验证：上述 Python 测试通过，前端 `npm run build` 通过。）

## 6. 运行 / 重启

```bash
cd D:\Develop\BossHunter
powershell -NoProfile -ExecutionPolicy Bypass -File "./scripts/windows/start_bosshunter.ps1" -SkipChrome
```

- 工作台地址：`http://127.0.0.1:8686`
- 专用 Chrome 需要自己打开并登录 BOSS 直聘（CDP 端口 9222，浏览器 runtime 端口 3456）。
- 只检查 AI 连接：`.venv/Scripts/python.exe -m bosshunter.main ai-status`
- 注意：启动脚本会先跑一次 browser connect 检查；没有打开 Chrome 时会有 warning，但工作台仍会启动。

## 7. 给下一个 AI 维护者的提醒

- 先读完本文件再改代码；用户偏好：中文回复、改动/安装前先告知、`config.yaml` 优先直接编辑（用 `.venv` 的 Python + PyYAML 读写），不要泄露/提交 key。
- 不要提交 `config.yaml`、`.config.credentials.yaml`、`data/`；给用户看的变更说明里不要回显 API key。
- 上游仓库是 PolyForm Noncommercial 许可；本地修改只供个人使用。若要把通用功能（分岗位招呼语、评分断连重试）提 PR，按 `CONTRIBUTING.md` 先开 Issue 讨论，PR 只带对应 commit，不要把个人配置、OpenCode 专属补丁混进去。
- 改动代码后记得检查服务是否需要重启，前端改动需要重新 `npm run build`。
- 如果上游更新后与本地改动冲突，优先保留用户定制行为（分岗位招呼语、OpenCode/httpx2 兼容、评分重试），再适配上游新逻辑。
