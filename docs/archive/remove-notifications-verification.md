# 2026-11-28 系统通知移除验收

已删除通知设置、权限申请、Notification 与 Service Worker 通知发送，以及通知专用后台心跳探测。旧 notifications 偏好会被清除；保留页面内心跳警告、数据过期提示与操作确认。

| 命令 | 输出 |
| --- | --- |
| `npm run typecheck` | 退出 0 |
| `npm test` | 34 files passed，270 tests passed |
| `npm run lint` | 退出 0 |
| `npm run format:check` | All matched files use Prettier code style! |
| `npm run build` | 退出 0 |
| `npm run e2e` | 184 passed，7 skipped |
| `git diff --check` | 退出 0 |

回归覆盖旧通知偏好开启且心跳超时的场景：Notification、权限申请、Service Worker 通知及原生 alert/confirm/prompt 调用记录均为空；通知入口不存在，刷新页面后也不恢复。页面内心跳警告正常显示。另验证后台所有轮询组暂停、返回前台恢复，以及迁移保留语言和轮询间隔。

查看 390px 和 1280px 设置页，通知入口为 0，页面错误列表为空，无横向溢出。独立复审未发现待修问题。

所有接口使用测试数据，未执行真实交易操作。未提交、未推送。此前通知开启功能的验收仅代表当时状态，当前以本记录及 remove-notifications 规格为准。
