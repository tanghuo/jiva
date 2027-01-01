# 文档索引

更新于 2026-12-12。日常操作从使用指南进入；方案与历史记录不代表功能已经上线。文档与当前行为冲突时，应核对代码和对应测试，不沿用旧权限说明或历史通过数量。

## 当前使用

| 主题 | 文档 |
| --- | --- |
| 安装、启动、备份 | [项目首页](../README.md)、[离线备份与校验](library-backup.md)、[经典版与新版切换](edition-compatibility.md) |
| 我的书桌、阅读和导出 | [使用步骤](usage.md#我的书桌)、[设计与查询基准](desk.md)、[带走笔记](note-export.md)、[12 月 12 日验证记录](library-validation-2026-12-12.md) |
| 内容、图集、关联、检索与共享 | [使用与配置](usage.md)、[CLI](cli.md)、[本机认证](local-authentication.md) |
| Agent 工作台 | [使用指南](agent-workbench-usage.md)、[引擎连接](chat-engines.md)、[文件附件](workbench-file-attachments.md) |
| 工作流与生图 | [工作流指南](workflows.md)、[生图与执行器](image-generation.md) |
| 磁力导入图集 | [使用和实施](magnet-import-implementation.md)、[日志与恢复补充](magnet-import-logging.md) |
| 参考图集 | [导入与浏览](reference-collections.md)、[设计决定](reference-collections-design.md)；真实完整白模原图验收待完成 |
| 学习能力 | [文字元素内学习](learning-capability.md)、[工作台指南中的操作说明](agent-workbench-usage.md#在内容库中学习) |
| Token 与账号额度 | [Token 用量](token-usage.md)、[额度浮动条实施及验证边界](quota-floating-bar-implementation.md) |
| 实验入口 | [AionUi](aionui-experiment.md)、[Jiva 源码 Demo](code-project-experiment.md) |

## 实现与维护参考

这些文档可能保留阶段性设计和测试记录；查当前操作时优先看上表。

- 界面与工作台：[设计系统](design-system.md)、[执行事件](workbench-execution-events.md)、[Antigravity 接入与后续修正](antigravity-workbench-design.md)。
- 工作流：[执行契约](workflow-design-and-implementation.md)、[运行页节点职责](workflow-run-node-responsibilities.md)、[已实施的界面整理](workflow-ux-redesign.md)。命名的最终输出不属于该界面整理的完成范围。
- 内容检索：[语义检索首版](semantic-retrieval-design.md)、[搜索相关性](search-relevance.md)、[关系方向](relation-directions-design.md)、[名称归一](vocabulary-design.md)。
- 视频：[自动标注与相似素材](video-auto-annotation-design.md)、[首帧整理](video-first-frame-organization.md)。
- 调用成本：[整理与图片描述优化记录](token-efficiency.md)。历史统计不等同于当前全量模型用量。
- 已有实现对应的设计：[磁力导入产品方案](jiva-磁力115导入工作流-最终方案.md)、[额度浮动条方案](quota-floating-bar-final.md)。当前差异和验证范围见各自实施记录。

## 待实施或后续方案

| 方案 | 当前边界 |
| --- | --- |
| [工作台交互打磨](workbench-interaction-polish.md) | 待逐项实施的清单；开始每项前复核当前代码，不能把旧现状描述当成最新缺陷 |
| [AionUi 集成设计](aionui-integration-design.md) | 应用内实验入口已有实现；业务工具桥接及产品替换不视为完成 |

## 文档维护

- 新方案注明日期、实施状态、代码依据和验证边界；完成后更新状态及入口。
- 当前指南描述正在使用的行为；过期或被替代的文档直接删除，并同步清理引用，不另设历史归档。
- 研究、Demo 自述与第三方许可证保留在各自目录，主索引不承担研究材料汇总。
