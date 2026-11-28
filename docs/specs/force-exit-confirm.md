# 手动平仓仅弹窗确认

- 概览和交易详情的手动平仓弹窗不再要求输入交易对。
- 弹窗确认才发送市价平仓请求；取消、Escape 不发送请求。
- 保留 allowControls、controlsAcknowledged 权限检查和 pending 防重复提交。
- 其他危险操作的交易对输入确认不变。
- 浏览器回归覆盖两处无输入确认、取消不请求、确认请求参数、Escape 及焦点行为。

验证：旧实现的详情回归因输入框数量为 1（预期 0）失败。修改后 `npm run typecheck`、`npm run lint`、`npm run format:check`、`npm run build` 均以 0 退出；`npm test` 为 287 passed；`npm run e2e` 为 183 passed、7 skipped。
