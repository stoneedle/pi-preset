# 全量定义同步｜开发 → 生产

存在旧实例时，先按[在途升级](upgrade.md)核对依赖。同步前解决差异，不能用保留两套互相冲突的定义代替一致性。

**下方事务成功提交后，生产库的 8 张定义表和定义二进制资源与开发快照一致。** 包括删除、工作稿和历史版本。生产实例、任务和历史变量不搬。不是按流程键挑行，也不是在目标环境重新发布。

传统 MySQL 9.5.2，同源库、同列序、InnoDB、无阻止替换的外键。把 `dev` 和 `prod` 换成不同的源库和目标库；异机先将一致快照的这九组数据装入目标实例的临时源库。确认生产在用版本都在源端：生产独有定义会被删除。暂停发布与流程写入，用独立连接整段执行，遇错停止并回滚，不能继续提交。

```sql
START TRANSACTION;

DELETE FROM prod.bpm_act_re_deployment;
INSERT INTO prod.bpm_act_re_deployment
SELECT * FROM dev.bpm_act_re_deployment;

DELETE FROM prod.bpm_act_re_procdef;
INSERT INTO prod.bpm_act_re_procdef
SELECT * FROM dev.bpm_act_re_procdef;

DELETE FROM prod.bpm_act_re_model;
INSERT INTO prod.bpm_act_re_model
SELECT * FROM dev.bpm_act_re_model;

DELETE FROM prod.bpm_act_process_file;
INSERT INTO prod.bpm_act_process_file
SELECT * FROM dev.bpm_act_process_file;

DELETE FROM prod.bpm_act_assignee;
INSERT INTO prod.bpm_act_assignee
SELECT * FROM dev.bpm_act_assignee;

DELETE FROM prod.bpm_act_extend_properties;
INSERT INTO prod.bpm_act_extend_properties
SELECT * FROM dev.bpm_act_extend_properties;

DELETE FROM prod.bpm_act_form_auth;
INSERT INTO prod.bpm_act_form_auth
SELECT * FROM dev.bpm_act_form_auth;

DELETE FROM prod.bpm_act_handle_auth;
INSERT INTO prod.bpm_act_handle_auth
SELECT * FROM dev.bpm_act_handle_auth;

DELETE FROM prod.bpm_act_ge_bytearray
WHERE DEPLOYMENT_ID_ IS NOT NULL OR NAME_ = 'source';
INSERT INTO prod.bpm_act_ge_bytearray
SELECT * FROM dev.bpm_act_ge_bytearray
WHERE DEPLOYMENT_ID_ IS NOT NULL OR NAME_ = 'source';

COMMIT;
```

**为什么最后一张带条件**：部署资源有部署 ID，模型源 `source` 可能没有。按原字节复制，删除和插入用同一条件，保留同表中的实例变量。不要覆盖 `bpm_act_ge_property` 的全局计数器。

**换版本时**核对实际发布写入的表和资源引用。定义的 `DEPLOYMENT_ID_ + RESOURCE_NAME_`、模型的 `EDITOR_SOURCE_VALUE_ID_` 必须命中。如果使用 `EDITOR_SOURCE_EXTRA_VALUE_ID_` 或 `bpm_act_procdef_info.INFO_JSON_ID_`，确认这些资源也被选中。

**库一致不等于运行时已切换**：同步不生成 Java 或刷新缓存。配套部署新旧定义所需的表单、Visitor 和监听器，按平台方式更新缓存；按改动核对新单实际选版和在途单续办；需核对用户入口时见[表格与表单](forms.md)。
