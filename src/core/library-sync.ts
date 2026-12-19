import { SHIPPED_PACK } from './builtin';
import { G } from './infra';
import { syncStudyQuestions } from './journey';
import {
  finishAnswerUpload, initBank, initStudyMemory, refreshLibrary, sendAnswers, serviceOnline, setServiceBase, takeAnswerUpload,
} from './library';
import { queueBankRefresh, refreshJobsSoon, tickJobs } from './library/jobs';

export async function initLibrary(standalone: boolean) {
  // 离线构建即使经 HTTP 打开，也不连接同源服务。
  setServiceBase(standalone ? 'file:' : '');

  await initStudyMemory(standalone);
  // 卡面在 cards/catalog.ts 里，启动时只把英语内置题库灌进 BANK。
  initBank(SHIPPED_PACK.id, SHIPPED_PACK.md);
  if (!standalone) probeLibraryService(performance.now());
}

let nextAnswerSync = 0;
let lastRefreshRun = '';
let nextServiceProbe = 0;

function probeLibraryService(now: number) {
  nextServiceProbe = now + 10_000;
  void refreshLibrary();
}

/** 每帧只推进本机服务的同步时钟；离线版不参与。 */
export function syncLibrary(now: number, homeVisible: boolean, taskbarOpen: boolean) {
  tickJobs(now, taskbarOpen || !!G.practice?.study);
  syncStudyQuestions();
  if (homeVisible && !serviceOnline() && now >= nextServiceProbe) probeLibraryService(now);
  if (now >= nextAnswerSync) {
    nextAnswerSync = now + 2000;
    const upload = takeAnswerUpload();
    if (upload) void sendAnswers(upload).then((ok) => {
      finishAnswerUpload(upload, ok);
      if (ok && upload.events.some(event => event.refill)) refreshJobsSoon();
    });
  }

  const refreshRun = G.practice ? G.runId : '';
  // 续档也要读取原题库，补题任务可能已从服务端的历史列表移除。
  if (refreshRun && refreshRun !== lastRefreshRun && G.runBankId !== SHIPPED_PACK.id) queueBankRefresh(G.runBankId);
  lastRefreshRun = refreshRun;
}
