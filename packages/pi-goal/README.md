# Thread Goal

基于 Michaelliv/pi-goal npm 0.1.7 的本地维护版本；来源、版权和 MIT 全文见 [第三方声明](../../THIRD_PARTY_NOTICES.md)。Pi 从共享设置加载本目录，不同时安装上游。

`/goal <objective>` 设置目标，`/goal status` 查看，`/goal pause` 暂停，`/goal resume` 续跑，`/goal clear` 清除。`--tokens 50k` 是用户可选预算，`/goal statusbar on|off` 控制页脚。工具 `create_goal` 只在用户明确授权启动或替换目标时使用。

续跑提示携带目标和剩余预算。上下文压缩后若目标已不在上下文，可用 `get_goal` 恢复；目标仍可见时直接沿用。按目标中有结束条件的一批成果连续推进；收口验证受影响结果并更新已有入口。完成前按实际成果判断，不要求另建逐条需求审计清单。

活动目标暴露 `update_goal`：`complete` 仅用于实际完成；`paused` 用于满足目标的真实阻塞停止条件、且无其余可推进工作时。后者保留未完成状态及用户续跑入口。工具不承担问题登记。

Goal 生命周期及用量自动保存在 Pi 原生 session；最终一轮仍计费，预算用尽停止续跑。重载会暂停活动目标，不自动恢复。安装或重载不改写其他正在运行的 session。
