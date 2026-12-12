import { fill } from "./inpaint";

// One worker per repair job, reused across its disjoint regions. The owner
// terminates the worker on cancellation, even inside a CPU-bound patch search.
self.onmessage = async ({ data }) => {
  try {
    await fill(data, (ratio) => self.postMessage({ ratio }));
    self.postMessage({ pixels: data.data }, { transfer: [data.data.buffer] });
  } catch {
    self.postMessage({ failed: true });
  }
};
