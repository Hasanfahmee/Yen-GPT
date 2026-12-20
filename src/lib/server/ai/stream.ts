export async function startStream(
  build: () => { textStream: ReadableStream<string> },
): Promise<ReadableStream<string>> {
  const reader = build().textStream.getReader();
  let first: ReadableStreamReadResult<string>;
  try {
    first = await reader.read();
  } catch (err) {
    try {
      await reader.cancel();
    } catch {}
    throw err;
  }

  return new ReadableStream<string>({
    start(controller) {
      if (first.done) controller.close();
      else controller.enqueue(first.value);
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (err) {
        controller.error(err);
      }
    },
    cancel(reason) {
      void reader.cancel(reason);
    },
  });
}
