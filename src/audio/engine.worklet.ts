import { FlowSetup, FlowVoice } from './jet';
import { EngineVoice, VoiceParams, VoiceSetup } from './voice';

declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor { readonly port: MessagePort }

type Message = { setup: VoiceSetup | FlowSetup } | { params: Partial<VoiceParams> };

class EngineProcessor extends AudioWorkletProcessor {
  private voice: EngineVoice | FlowVoice | null = null;
  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<Message>) => {
      if ('params' in data) return this.voice?.set(data.params);
      this.voice = 'flow' in data.setup ? new FlowVoice(data.setup, sampleRate) : new EngineVoice(data.setup, sampleRate);
      this.voice.onCrackle = (bank, strength) => this.port.postMessage({ bank, strength });
    };
  }
  process(_in: Float32Array[][], outputs: Float32Array[][]): boolean {
    const [left, right] = outputs[0];
    if (left) this.voice?.render(left, right ?? left);
    return true;
  }
}
registerProcessor('engine', EngineProcessor);
