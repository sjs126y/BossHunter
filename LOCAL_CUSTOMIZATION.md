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
| `feat: 岗位池支持跨页全选与安全的批量操作` | 岗位池“全选全部 N 条”（按当前筛选跨页）、批量投递自动跳过不符合条件岗位、回收站分批提交 | `web/server.py`、`web/frontend/src/hooks/useJobSearch.ts`、`web/frontend/src/pages/DashboardPage.tsx`、`DashboardPage.jobsPool.test.tsx`、`tests/test_web_api_routes.py` |
| `feat: 监视 AI Token 用量并修复平台预设招呼语重复发送` | 记录每次模型调用的输入/输出/缓存命中/缓存写入并按任务汇总；平台预设弹窗不再自动确认 | `ai/credentials.py`、`db.py`、`web/server.py`、`web/tasks.py`、`executor/sender.py`、`ScoringProgress.tsx`、`useDashboard.ts`、相关测试 |

## 2. 本地定制功能说明

### 2.1 分岗位固定招呼语（AI 判定标签）

- 相关配置在 `profile.greeting_templates`：列表，每项 `{label, description, greeting}`；`description` 是给 AI 看的分类标准，`greeting` 是命中后原样发送的文案（≤300 字）。
- **只在 `profile.ai_greeting_enabled: false` 时启用**；开启 AI 招呼语时仍走原逻辑，不受该功能影响。
- 生成招呼语时，`greeter._classify_job_tag` 调用配置的 AI，输入岗位标题、公司、JD 摘要（前 2000 字）和所有标签说明，返回 JSON `{"label": "标签名或 other"}`；标签名匹配忽略大小写和空格。
- 匹配到标签 → 使用对应 `greeting`；AI 返回 `other`/无法识别 → 使用 `fixed_greeting`；`fixed_greeting` 为空 → 使用第一个标签的招呼语。
- AI 调用抛出 `AIRequestError`（鉴权、网络等）时，本轮剩余岗位改用兜底招呼语，不会中断批次；结果写入 `history` 表 `action='greeting_tag'`，并在日志打印「AI 判定标签：xxx」。
- 配置页（关闭 AI 生成招呼语后）出现「分岗位招呼语（AI 自动判定标签）」编辑区，可增删标签；前后端都会校验：标签非空、≤40 字、不重复，判定说明非空、≤500 字，招呼语非空、≤300 字。
- `server.py` 的 `_refresh_greeting_settings` 白名单已包含 `greeting_templates`，长驻监测任务会读取新配置。
- 当前 `config.yaml` 配置了 5 个标签（`Java 后端`、`AI Agent / 大模型应用`、`软件测试`、`IT 实施 / 运维 / 技术支持`、`数据分析 / AI 评测`）和中性的 `fixed_greeting` 兜底文案（未命中标签时不会落到第一个标签）；详见 2.4。用户要求 Java 后端招呼语**不要提“实习经历”**（本人就是来找实习的）。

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

### 2.4 当前求职搜索配置（2026-12-17 扩容）

- `config.yaml` 的 `search` 与 `platforms.boss.search` 保持同步：18 个关键词（`Java实习`、`后端开发实习`、`Java开发`、`软件开发实习`、`Python实习`、`Agent开发`、`AI应用开发`、`大模型应用`、`智能体开发`、`RAG`、`AI实习生`、`软件测试实习`、`测试开发实习`、`实施工程师实习`、`技术支持实习`、`IT运维实习`、`数据分析实习`、`信息化实习`）；11 个城市（北京、杭州、上海、深圳、广州、东莞、佛山、南宁、珠海、成都、武汉），`profile.target_cities` 同步；`max_pages: 3`。
- 理论上限为 18 × 11 × 3 = 594 个搜索页（不是 378，因为当前是 11 个城市）。`collection.daily_search_page_limit: 60`、`daily_detail_page_limit: 900`、`city_yield_policy.enabled: true`、`collection_delay_multiplier: 1.5` 均未放宽；实际采集仍受单日页额度和低产城市策略限制。`collection.auto_score_default: true`、`scoring.threshold: 71`、`scoring.max_candidates: 40` 保持启用，`profile.hr_active_max_days: 3` 保持启用。
- 岗位去重：采集时 `orchestrator.JobProcessor.inspect` 调用 `job_identity_exists`，按 `(source_platform, source_job_id)` 跨所有关键词和城市判重，入库时 `insert_job_if_new` 兜底。2026-12-17 核对 `data/bosshunter.db` 共 72 个岗位，`source_job_id` 重复 0 组、标题+公司重复 0 组。
- 实习时长与匹配度：没有独立的“实习时长硬过滤”配置字段；AI 评分（`ai/scorer.py`）读取完整简历（含“可随时到岗，实习 6 个月以上”）和完整 JD，在评分理由中核对每周到岗天数、可实习时长等要求，再由 `scoring.threshold: 71` 筛选。`profile.recruitment_type` 已从无效值“实习”改为系统支持的 `both`（原值在评分提示中会被当作“未填写”）。如果以后需要按具体时长做硬性过滤，要新增结构化配置字段并在采集/预筛层解析 JD 或 BOSS 卡片标签，不能直接复用 `allow_internship` 布尔值。
- 分岗位招呼语 5 类：`Java 后端`、`AI Agent / 大模型应用`、`软件测试`、`IT 实施 / 运维 / 技术支持`、`数据分析 / AI 评测`；`ai_greeting_enabled: false` 仍为固定文案模式。`fixed_greeting` 为中性兜底（AI 返回 `other`、无法识别或分类接口异常时使用）。2026-12-17 用真实 AI 对 8 条示例岗位（Java 后端、Agent 开发、软件测试、ERP 实施、IT 运维、AI 大模型评测、数据分析、AI 产品经理）分类，全部符合预期（最后一条为 `other` → 兜底）。
- 修改前备份在 `data/backups/config.yaml.bak-*-before-search-expand`（`data/` 不入 git）。

### 2.5 岗位池跨页全选与批量操作

- 岗位池工具栏在“选择本页”旁新增“全选全部 N 条”。点击后调用 `/api/jobs/search?...&ids_only=1`，按当前筛选条件（关键词、评分、薪资、状态、城市、学历、招聘类型、来源平台、采集时间）返回**全部**匹配岗位 ID，不受分页 `limit/offset` 限制；再次点击“取消全选”清空。所有筛选条件都与列表共用 `buildJobSearchParams`，避免两处参数漂移。
- 切换筛选条件或保存配置会清空当前选择并中止未完成的全选请求；5 秒自动刷新列表不会清空选择。
- 移入回收站：选中超过 500 条时前端按每批 500 条调用 `/api/jobs/soft-delete`，避免 `db._normalize_job_ids` 单次最多 1000 条的上限；确认框只弹一次。
- BOSS 一键投递：岗位池调用 `/api/workbench/deliver` 时传 `only_eligible: true`。后端仅保留 BOSS 平台、状态为“待确认/已确认”、招呼语不处于待选择（`greeting_selection != 'pending'`）的岗位，并在响应中返回 `skipped_count`；若一个都不符合则返回 409 `code=no_deliverable_jobs`。不传该参数或传 `false` 时保持原有严格校验语义，旧调用方和既有测试不受影响。
- 2026-12-17 验证：`tests/test_web_api_routes.py` 151 项通过（新增 `ids_only` 与 `only_eligible` 两项；顺带修正旧测试 `test_workbench_returns_today_and_cumulative_funnel_counts` 的夹具未写发送历史的问题）；前端 17 个测试文件 105 项通过（新增岗位池跨页全选/投递/移入回收站 3 项），`npm run build` 通过。后端和前端均已重启/重新构建，`http://127.0.0.1:8686` 已在提供新版本。

### 2.6 AI Token 用量监视（2026-12-17）

- `ai/credentials.py` 在 Anthropic 与 OpenAI 兼容两条真实调用路径收到响应后读取 `usage`，统一归一化为：`input_tokens`（总输入，= Anthropic 新输入 + `cache_read_input_tokens` + `cache_creation_input_tokens`；OpenAI 用 `prompt_tokens`）、`output_tokens`、`cached_input_tokens`（缓存命中）、`cache_creation_input_tokens`（缓存写入）和 `total_tokens`。OpenAI 从 `prompt_tokens_details.cached_tokens` 或 `prompt_cache_hit_tokens` 取缓存命中。每个返回了 usage 的 API 尝试都会记一条（包括截断后重试成功的尝试）；连接失败等没有响应的尝试不计。
- `db.py` 新增 `ai_usage_events` 表和 `record_ai_usage()`、`get_ai_usage_summary()`。`web/server.py` 的 `_task_config` 注入 `_usage_db_path`，`web/tasks.py` 的 `_run` 注入 `_usage_task_id`，因此监控只对工作台任务生效，任务内并发评分线程按各自 `task_id` 汇总；写入失败会被静默跳过，绝不影响评分/招呼语/发送。直接调用 AI 的旧单元测试没有 `_usage_db_path`，不会写真实数据库。
- `/api/workbench` 新增 `ai_usage: {task, today}`：`task` 是当前运行任务或最近一次任务的累计，`today` 是本机自然日累计；每 5 秒随工作台轮询刷新。`ScoringProgress.tsx` 在评分进度下方显示“输入（含缓存）、输出、缓存命中及命中率、缓存写入（有则显示）、合计、模型调用次数”。缓存命中率 = `cached_input_tokens / input_tokens × 100%`；提供商未返回缓存字段时显示 0/0.0%。
- 说明：该功能从本版本部署后开始记录，部署前已经完成的评分调用无法追溯。真实 OpenCode Go 小请求探针已验证 Anthropic 路径能落库（示例：输入 9、输出 2、缓存命中 0）；部署后 `/api/workbench` 的 `ai_usage.task/today` 结构正常，库中 `ai_usage_events` 表已创建。

### 2.7 修复 BOSS 平台预设招呼语导致重复发送（2026-12-17）

- 现象：截图里同一 HR 收到两条招呼语，第一条是 BOSS 平台生成的预设文案，第二条是配置里的固定模板；数据库只记录了第二条 `sent`（平台预设那条不经过 BossHunter 的记录路径）。
- 根因：`executor/sender.py` 的 `_handle_greet_popup` 检测到 BOSS 预设招呼语弹窗（`.greet-boss-pop`/`.greet-pop` 或包含“预设招呼语/默认招呼语/自动招呼语/打招呼语”的弹窗）时调用 `_confirm_preset_greeting`，点击确认后**平台文案已经先被发送**；随后正常流程进入聊天页，又发送自定义招呼语，造成同一会话两条消息。该问题只在首次沟通出现平台预设弹窗时触发。
- 修复：`_handle_greet_popup` 现在遇到预设招呼语弹窗不再自动确认，直接返回失败 `platform_preset_greeting_requires_manual`（历史说明包含“重复”；发送循环会把该岗位标为 `error` 并继续后续岗位，同时关闭页面）。`_confirm_preset_greeting` 保留为底层函数但不再被发送流程调用；设置时间窗口检查仍在最前。已经发出去的双消息无法自动撤回；此后遇到平台预设弹窗的岗位会停在“发送失败/需人工处理”，请在 BOSS 中人工处理后再重试。`tests/test_job_selection.py` 已更新对应测试并新增防重复断言。
- 2026-12-17 验证：`tests/test_job_selection.py` 30 项通过；`tests/test_send_windows.py`、`tests/test_ai_credentials.py` 等 105 项通过；`tests/test_web_api_routes.py` 152 项通过；前端 17 个测试文件 107 项通过；`npm run build` 与 `py_compile` 通过。服务已重启，静态资源哈希 `index-3X_QcOCf.js`。

### 2.8 求职方向偏好与运维/实施/测试评分校准（2026-12-18，最终版）

- 新增 `profile.career_preference`（求职方向偏好，默认空字符串，UI/API 限制 800 字）。配置页“个人信息”和 `web/config_schema.json` 同步；`server.api_config_post` 校验文本类型和 800 字上限。最终个人值：主方向 Java 后端 / AI 应用；正在学习软件测试、IT 实施、运维、技术支持等方向，愿意接受这些方向的实习机会积累经验；**这些只表示学习意愿和求职开放度，不代表已有岗位经验，评分仍以简历证据和 JD 要求为准**。修改前备份：`data/backups/config.yaml.bak-20261218-123411-before-balanced-scoring`。
- 发展过程：首版“相邻岗位从宽规则”给核心职责设了 24 分下限、工具行业默认 6-9、并限制封顶只用于明显不相关岗位；按此重评 65 个原有 filtered 岗位后 52 个变为 ready，明显偏松（很多纯测试/运维/软件支持岗位从 40-60 分升到 74-80，硬件测试、游戏 QA、纯行政也接近通过）。当天按反馈收紧为最终版“相邻岗位评估”规则：
  - **意愿不等于经验**：正在学习/愿意接受只能作为培养潜力，不能单独作为通过依据；主方向（Java 后端/AI 应用）仍按实际证据评分。
  - 只有 JD 日常核心职责与简历中的具体实践（Java/Python、后端接口、数据库/缓存/消息队列、接口联调、异常与边界、幂等/状态流转/对账、权限/日志排查、脚本/实验评估等）**逐项明确可迁移**时，才按相邻岗位给实质分：软件测试/测试开发中的接口或功能验证、缺陷定位、自动化/测试工具开发给核心职责 24-34；技术支持/实施/运维中的系统联调、部署支持、数据/日志排查、脚本自动化等给 22-32；可迁移证据具体实践 18-22，仅通用背景/课程/意愿 8-14。
  - 仅部分职责相关或需要大量新领域知识（硬件测试、芯片/EDA、机器人仿真、游戏 QA、网络工程、纯行政、特定 ERP 模块实施）核心职责 8-20；工具行业 2-4。初级测试/技术支持/ERP 实施等若 JD 未把工具列为明确必备或允许培养，常见工具流程给 5-7（不给默认 6-9，也不因未列出直接给 2-4）。未写明的每周到岗天数、实习时长、薪资接受度只列待确认，不扣硬性要求分。
  - 封顶更严格：`weak_core_transfer` 最高 70，核心职责缺少直接或实质相邻证据、只有通用背景/学习意愿，或岗位偏硬件/芯片/游戏 QA/纯行政等时必须填写，不再因岗位名称带“测试/运维/实施/技术支持”豁免；`technical_required` 只用于 C/C++ 底层/嵌入式、芯片/硬件/EDA、算法研究、深度网络工程等高度专业硬技术，普通测试/技术支持/ERP/基础运维工具不触发。评分原则写入“宁缺毋滥”。
- 最终稿真实 AI 试评（不写库）：软件测试初级 78→75、测试开发 78→77、中国电信安全软件测试 78→72（通过）；实施 74→60、技术支持（金山）77→53、运维（道一云）78→68、游戏测试 74→65、行政（IT）77→39（不通过）。
- 数据库校准：先按最终稿重评当前仍为 ready 的 34 个相邻方向岗位，4 个保持 ready（项目经理-鸿翼 75、ERP开发-长泱 79、技术支持-中测智绘 73、测试实习生-浙江大沩 76），30 个回到 filtered；又重评 2 个泛化“实习生”岗位（中合建 76→81 仍 ready，臻善 73→60 filtered）。其余当时为 `rejected/sent` 的岗位是用户已处理记录，未触碰。最终活跃岗位状态：**filtered 381、rejected 53、ready 38、sent 35、error 3（共 510）**；ready 里主要剩余 Java/AI/后端开发岗，运维/实施/测试相邻方向仅少数真正能逐项对应职责的岗位保留。明细：`data/backups/balanced-rescore-20261218-140746.json`；此前偏松结果仅作历史记录保留在 `data/backups/rescore-ops-testing-20261218-104406.json`。
- 验证：`tests/test_scoring_preferences.py`（3 项）加 `test_scoring_evidence.py`、`test_scoring_config.py`、`test_web_api_routes.py` 共 171 项 + 53 子测试通过；改造前后前端均 107 项通过，`npm run build` 通过（哈希 `index-CkAGt6QM.js`）；`py_compile` 通过。BossHunter 服务已重启加载最终提示词（`-SkipChrome`，Chrome/登录态需自行打开）。

### 2.9 本机 Clash 代理残留清理（2026-12-18）

- 诊断：Windows WinINET 系统代理 `ProxyEnable=1`、`ProxyServer=127.0.0.1:7897`；同时用户级环境变量 `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY` 均指向 `127.0.0.1:7897`，DSH 当前进程环境也继承了它们。只要 Clash 退出而代理环境仍存在，新启动的 DSH/Node 请求就会连到无人监听的 7897 而失败；直接绕过代理访问 `https://api.deepseek.com` 能拿到 HTTP 401（TLS 与网络本身通）。
- 已处理：删除用户级 `HTTP_PROXY`、`HTTPS_PROXY`、`ALL_PROXY` 及对应小写变量（`NO_PROXY=localhost,127.0.0.1,::1` 保留不影响直连）。当前已运行的 DSH 进程需完全退出后重新打开才会拿到新环境。
- 系统代理：当前 Clash Verge 仍在运行，所以 WinINET 代理开关保留给 Clash 正常使用；退出 Clash 时应在 Clash Verge 中关闭“系统代理”开关或启用关闭时恢复。若异常退出仍残留，运行工作区根目录 `reset-clash-proxy.ps1`（Clash 运行中默认只清用户环境变量并给出提示；加 `-DisableSystemProxy` 或先正常退出 Clash 后再运行会同时把 `ProxyEnable` 置 0 并清空 `ProxyServer`）。随后重启 DSH。
- 后续建议：不要给 Clash 配置持久化的全局 `HTTP_PROXY/HTTPS_PROXY/ALL_PROXY` 用户变量；需要代理的终端只在单个会话临时设置，或让 Clash 用系统代理/TUN；DSH 这类 Electron/Node 应用在没有代理变量且 Clash 关闭时就能直连。

### 2.10 分岗位招呼语标签覆盖与 BOSS 平台预设招呼语排查（2026-12-18）

- 排查结果：数据库中最近 43 个已生成招呼语的岗位 **全部命中标签**（AI Agent / 大模型应用 28、Java 后端 13、软件测试 1、IT 实施 / 运维 / 技术支持 1），`greeting_tag` 历史没有一条是 `other`/未识别/固定招呼语兜底，且 43 条招呼语文本全部等于某个模板而不是 `fixed_greeting`。因此 BOSS 聊天里出现的“平台固定招呼语”不是标签分类没匹配，而是 **BOSS 账号自己配置的默认/预设招呼语弹窗**：12:26 本地时间那批中有 3 个岗位触发 `platform_preset_greeting_requires_manual`，被保护逻辑停止并标成 `error`（华云科技、贝联珠贯、要务科技），没有发送自定义模板。
- 对 BOSS 平台侧的解决：请在 BOSS 直聘（网页或 App）的打招呼语/求职设置里**关闭自动招呼语或清空默认招呼语**（只保留 BossHunter 的分岗位模板发送）。`executor/sender.py` 的该错误历史文案已补充这条提示。已经由平台发出去的固定招呼语无法撤回；在关闭平台预设弹窗之前，BossHunter 遇到该弹窗会继续安全停止而不是自动确认造成重复。
- 标签覆盖改进：抽测当前 38 个 ready 岗位的分类器结果，33 个正常，4 个返回 `other`：泛化“实习生”（中合建咨询）、全栈开发实习生（深至）、Golang 后端开发实习生（游卡）、Python 开发实习生（设备监控/BI 报表方向）。新增第 6 个模板 `通用软件开发 / 后端`（覆盖通用软件开发、全栈、Python/Go 等非 Java 主栈但无法归入 Java 后端/AI Agent 等已有标签的开发岗；文案 167 字，配置校验通过）；同时更新 `JOB_TAG_PROMPT`：混合岗位选最接近、占比最大的标签，不得因方向多输出 `other`；泛化开发标题必须结合 JD，只要核心是写代码/做软件/后端全栈就在开发类标签中选最接近项，只有纯销售/纯行政/纯设计/非技术运营才输出 `other`。个人配置备份：`data/backups/config.yaml.bak-20261218-142407-before-generic-dev-greeting`。
- 重测：全栈开发实习生、Golang 后端开发实习生、Python 开发实习生均命中 `通用软件开发 / 后端`；测试实习生仍命中 `软件测试`、技术支持/项目经理命中 `IT 实施 / 运维 / 技术支持`、AI Agent/Java 命中原标签；泛化咨询“实习生”仍为 `other` → 中性兜底（合理）。`tests/test_greeting_templates.py`、`test_fixed_greeting.py`、`test_job_selection.py` 共 46 项通过。需要重启 BossHunter 服务加载新的 greeter 提示词与模板校验。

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

（2026-12-17 搜索配置扩容后验证：`test_greeting_templates.py`、`test_fixed_greeting.py`、`test_greeting_preference.py`、`test_greeting_internship_defaults.py`、`test_web_config_api.py`、`test_internship_guard.py`、`test_scoring_retry.py`、`test_ai_credentials.py`、`test_config_credentials.py` 共 236 项通过；`test_collection_orchestrator.py`、`test_collection_models.py`、`test_prefilter_salary.py`、`test_job_filters.py` 共 99 项通过；`greeting_config_error` 为空，`normalize_collection_options` 解析出 18 个关键词、11 个城市、3 页且城市编码齐全；`bosshunter ai-status` 正常。2026-12-15 上次验证时前端 `npm run build` 通过，本次未改前端代码。）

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
