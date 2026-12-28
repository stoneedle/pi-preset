# 在途升级：新单用新版，旧单按原定义办完

先分清两个问题：开发与生产要有**完全一致的一套定义**；一套定义里可以同时包含多个版本。上线新版本不等于把旧实例改成新版本。只要旧路线仍能合法办完，保持实例、任务、变量和历史不动。

## 发布前，从目标环境查仍在使用什么

不要只数待办。等待、挂起、汇聚、调用子流程的实例可能暂时没有人工任务。传统 MySQL 可用下面的只读查询分组，再用实例 ID 对照业务对象和任务。按当前库核实字段；定义缺失也要看见。

```sql
SELECT e.PROC_DEF_ID_, d.KEY_, d.VERSION_, d.REAL_VERSION, d.DEPLOYMENT_ID_,
       e.ACT_ID_, e.SUSPENSION_STATE_, COUNT(DISTINCT e.PROC_INST_ID_) AS instances
FROM bpm_act_ru_execution e
LEFT JOIN bpm_act_re_procdef d ON d.ID_ = e.PROC_DEF_ID_
GROUP BY e.PROC_DEF_ID_, d.KEY_, d.VERSION_, d.REAL_VERSION, d.DEPLOYMENT_ID_,
         e.ACT_ID_, e.SUSPENSION_STATE_;

SELECT PROC_DEF_ID_, TASK_DEF_KEY_, COUNT(*) AS tasks
FROM bpm_act_ru_task GROUP BY PROC_DEF_ID_, TASK_DEF_KEY_;
```

同一实例可能有多个执行位置，分组数不能直接相加。按**完整定义 ID**对照开发快照，核对部署资源字节、节点参与者、表单与权限、事件绑定。相同 key 和版本号不保证 ID 一致；同 ID 的原地修改也会改变旧单。还要核对历史回看引用的定义。发现差异先查清来源、恢复共同的权威历史基线，不直接覆盖、不在生产另发一版凑版本号。

把开发快照装入临时源库后，先查目标在用定义的差异。下面以 `dev` 表示源快照、`prod` 表示目标，**只读**。返回的每一行都要在全量同步前查清；没有差异也只说明这些引用和 BPMN 主资源匹配，不代表所有扩展表、图片、代码或权限一致。

```sql
WITH used AS (
  SELECT PROC_DEF_ID_ AS id FROM prod.bpm_act_ru_execution
  UNION SELECT PROC_DEF_ID_ FROM prod.bpm_act_ru_task
  UNION SELECT PROC_DEF_ID_ FROM prod.bpm_act_hi_procinst
)
SELECT u.id, p.DEPLOYMENT_ID_ AS prod_deploy, d.DEPLOYMENT_ID_ AS dev_deploy
FROM used u
LEFT JOIN prod.bpm_act_re_procdef p ON p.ID_=u.id
LEFT JOIN dev.bpm_act_re_procdef d ON d.ID_=u.id
LEFT JOIN prod.bpm_act_ge_bytearray a
  ON a.DEPLOYMENT_ID_=p.DEPLOYMENT_ID_ AND a.NAME_=p.RESOURCE_NAME_
LEFT JOIN dev.bpm_act_ge_bytearray b
  ON b.DEPLOYMENT_ID_=d.DEPLOYMENT_ID_ AND b.NAME_=d.RESOURCE_NAME_
WHERE p.ID_ IS NULL OR d.ID_ IS NULL OR a.BYTES_ IS NULL OR b.BYTES_ IS NULL
   OR p.DEPLOYMENT_ID_<>d.DEPLOYMENT_ID_ OR p.RESOURCE_NAME_<>d.RESOURCE_NAME_
   OR NOT (p.REAL_VERSION <=> d.REAL_VERSION) OR a.BYTES_<>b.BYTES_;
```

## 一张旧单接下来还会用什么

沿实际执行位置看剩余路径，包含可能退回的节点、重提、分支和被调流程。区分三种变化：

- **只改应用即可**：例如原路由仍给出申请 ID，新表单仍可按此查单。复用同一表单和查询；修复旧单也适用的错误，不复制整套旧页面。已创建待办的地址、描述可能已经固化，不因新发布自动更新。
- **改变了定义契约**：例如换节点、表单入参、变量类型、监听时点。通过画布发新版本，保留旧定义及其依赖。按实际定义和生成版本确认旧 Visitor、监听器是否仍可解析。旧回调在原入口委托给共用业务逻辑；旧单缺新字段时先看能否从原有事实取得。不要让所有实例按最新版节点表执行，也不要用今天的值伪造过去的事实。
- **缺少不可推导的业务事实或合法接收人**：先看能否正常补录、恢复组织配置、原生转办或按原流程退回。只有确实不能沿原路径继续，才进入干预判断。旧版摘要不够美观本身不是改写历史的理由。

例：新表单把编制人写进业务表，旧单没有这一列的值。若旧单的提交任务已保留实际办理人，而且这正是所需事实，按同一业务和实例查原提交任务即可，不必回写。若要的是法定签字人而历史只记录经办人，就不能用经办人代签，须让有权人员核实、补签或重走经确认的环节。

例：审批中新增一道复核。若只对新申请生效，旧单直接按旧图办结；若明确要求所有未签发申请均须复核，先核对旧图能否合法到达该环节。不能时把受影响的单列出来，不能擅自跳过复核，也不能简单改定义 ID。

## 还没有在途单，也要检查新单能否走完

按新版实际表达式核对目标环境的角色 ID、组织范围、有效用户、业务授权和表单入口。不能只对角色名称，也不要把候选角色之一为空误判成整个节点无人。例如「部门负责人或检测部长」要看合并后的可办人；「本系统授权签字人」要按业务系统核对授权。角色或授权缺失时，先由业务确认谁负责，再通过原生入口配置；不复制开发人员关系，不降低校验。

同一历史定义 ID 的资源字节不同时，比较实际节点、条件、事件及待办／已办地址。例如同一 Web 地址补了空终端键，与改变审批规则不是一回事。确认历史入口能用后，仍交付同一份权威定义，不留两套同 ID 异内容资源。

## 切换、回退与退役

先让应用、路由和数据结构能同时服务两代定义，再按[全量同步](migration.md)切换，更新实际缓存。不能并存时在同一停写窗口完成切换，恢复办理前核对依赖。按风险从旧版本选真实在途位置，确认旧单后继、退回重提和结束仍有入口，新单选中新版。不要为了验证推进客户的真实待办。生产现场只能只读核对时，明确哪些路径是在其他环境验证的。

回退前查是否已有新版实例或已发生不可逆业务动作。已有新版单时，不能直接撤掉它们依赖的定义、代码或字段；先保证两代都能继续，再决定回退发起入口还是向前修复。最后一张旧单办结后才能移除只用于旧版执行的逻辑，历史详情和流程图需要的资源另按实际引用保留。

## 确实需要干预时

逐类说明：受影响实例和业务单、原路径为什么走不通、哪个事实缺失、谁能确认、最小操作、操作后谁接着办、怎样核对与恢复。优先使用平台已有操作，不把重新发起、改运行表或补造审批记录当作版本升级。涉及改写客户数据、迁移实例或改变审批责任时，先取得具体授权；在隔离副本验证，保留操作前依据，按确认范围执行并核对业务结果、待办归属和历史连续性。不能恢复的签署、通知等外部结果须单列说明。
