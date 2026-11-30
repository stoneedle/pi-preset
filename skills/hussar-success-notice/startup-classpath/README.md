# Startup JAR Gate

源码取自 `hussar-best-practice` 提交 `7d4482fd6829b4c43f6cf22a5db65185839175f3` 的 `backend-startup/fixes/jar-classpath/files/tools/startup-classpath`，算法与 POM 原样保留。本技能维护该副本；构建产物不进 Git，也不复制到业务项目。

仅针对 JDK 8 `sun.misc.URLClassPath` 的普通 JAR 阴性类查找。Agent 保留原始迭代顺序，仅在真实 SpringApplication.run 的当前线程作用域内过滤；目录、资源枚举、未知布局及 JARINDEX 走原实现。退出后释放包事实和 loader 引用，保留 inactive guard。布局不支持会输出 inactive，不代表优化成功。

Javassist 3.28.0-GA 通过 Maven 获取，适用 MPL 1.1 / LGPL 2.1 / Apache 2.0 多许可证；项目页面 https://www.javassist.org/ 。Agent 没有隔离 Javassist，应用本身的版本可能优先，需核对实际环境。
