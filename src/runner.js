// Batch orchestration is kept free of DOM code so it can be exercised with a fake HTTP transport.

function friendlyTaskError(error) {
  if (error instanceof PanError) {
    const advice = {
      auth: "请先在对应网盘官网登录，再回到脚本页面重试。",
      password: "请核对提取码；如仍失败，分享可能已更新或失效，请重新获取分享链接。",
      verification: "请先在浏览器里打开该分享并完成验证，再回来重试。",
      capacity: "请清理网盘空间或更换保存目录。",
      limit: "可尝试减少单次链接数量或使用网盘网页端手动保存。",
      parse: "可刷新分享页面或稍后重试；如仍失败，可能是网盘页面结构更新。"
    }[error.kind];
    return advice ? `${error.message} ${advice}` : error.message;
  }
  return error && error.message ? error.message : String(error);
}

/**
 * 顺序处理分享链接：单个失败不会中断其它任务；停止时未开始的任务标记为 cancelled。
 * onEvent 事件：task-start / progress / task-success / task-error / task-cancelled。
 */
async function runBatch(entries, options = {}) {
  const token = options.token || createCancelToken();
  const onEvent = typeof options.onEvent === "function" ? options.onEvent : () => {};
  const results = new Array(entries.length);
  const providerOptions = { ...(options.providerOptions || {}) };
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (token.cancelled) {
      results[index] = { id: entry.id, entry, status: "cancelled", message: token.reason || "已停止" };
      onEvent({ type: "task-cancelled", index, entry, message: results[index].message });
      continue;
    }
    onEvent({ type: "task-start", index, entry });
    try {
      const provider = (options.createProvider || createProvider)(entry.provider, {
        ...providerOptions,
        http: options.http,
        retries: options.retries,
        batchSize: options.batchSize,
        token,
        onProgress(message) { onEvent({ type: "progress", index, entry, message: String(message || "") }); }
      });
      const result = await provider.transfer({
        key: entry.key, password: entry.password || "", destination: options.destination || "/网盘链接批存"
      });
      results[index] = { id: entry.id, entry, status: "success", message: result.message || "保存完成", detail: result };
      onEvent({ type: "task-success", index, entry, message: results[index].message, detail: result });
    } catch (error) {
      if (token.cancelled || (error instanceof PanError && error.kind === "cancelled")) {
        results[index] = { id: entry.id, entry, status: "cancelled", message: token.reason || "已停止" };
        onEvent({ type: "task-cancelled", index, entry, message: results[index].message });
      } else {
        results[index] = { id: entry.id, entry, status: "error", message: friendlyTaskError(error), error };
        onEvent({ type: "task-error", index, entry, message: results[index].message, error });
      }
    }
  }
  return results;
}
