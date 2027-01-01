import {proofread} from './proofread';

self.onmessage = (event: MessageEvent<string>) => {
  self.postMessage(proofread(event.data));
};
