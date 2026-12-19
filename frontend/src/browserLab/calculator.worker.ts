import { runRHF, type RHFResult } from "./rhf.ts";

export type Reply = { result: RHFResult } | { error: string };
self.onmessage = (event: MessageEvent<string>) => {
  let reply: Reply;
  try {
    reply = { result: runRHF(event.data) };
  } catch (error) {
    reply = {
      error:
        error instanceof Error
          ? error.message
          : "계산이 중단됐습니다. 좌표를 확인해 주세요.",
    };
  }
  self.postMessage(reply);
};
