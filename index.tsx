/* tslint:disable */
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {GoogleGenAI, LiveServerMessage, Modality, Session} from '@google/genai';
import {LitElement, css, html} from 'lit';
import {customElement, state} from 'lit/decorators.js';
import {createBlob, decode, decodeAudioData} from './utils';
import './visual-3d';
import './visual';
import './visual-circle';

@customElement('gdm-live-audio')
export class GdmLiveAudio extends LitElement {
  @state() isRecording = false;
  @state() status = '';
  @state() error = '';
  @state() visualizer = '3D Sphere';
  @state() sentimentScore = 0; // -1 (negative) to 1 (positive)
  @state() selectedModel = 'gemini-2.5-flash-native-audio-preview-12-2025';
  @state() selectedVoice = 'Puck';
  @state() systemPrompt = 'You are a helpful assistant.';

  private client: GoogleGenAI;
  private session: Session;
  // FIX: `webkitAudioContext` is not a standard property on `Window`. Casting to `any` for compatibility.
  private inputAudioContext = new (window.AudioContext ||
    (window as any).webkitAudioContext)({sampleRate: 16000});
  // FIX: `webkitAudioContext` is not a standard property on `Window`. Casting to `any` for compatibility.
  private outputAudioContext = new (window.AudioContext ||
    (window as any).webkitAudioContext)({sampleRate: 24000});
  @state() inputNode = this.inputAudioContext.createGain();
  @state() outputNode = this.outputAudioContext.createGain();
  private nextStartTime = 0;
  private mediaStream: MediaStream;
  private sourceNode: AudioBufferSourceNode;
  private scriptProcessorNode: ScriptProcessorNode;
  private sources = new Set<AudioBufferSourceNode>();
  private sentimentHistory: number[] = [];

  static styles = css`
    #status {
      position: absolute;
      bottom: 5vh;
      left: 0;
      right: 0;
      z-index: 10;
      text-align: center;
      color: white;
      font-family: sans-serif;
    }

    .controls {
      z-index: 10;
      position: absolute;
      bottom: 10vh;
      left: 0;
      right: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-direction: column;
      gap: 10px;

      button {
        outline: none;
        border: 1px solid rgba(255, 255, 255, 0.2);
        color: white;
        border-radius: 12px;
        background: rgba(255, 255, 255, 0.1);
        width: 64px;
        height: 64px;
        cursor: pointer;
        font-size: 24px;
        padding: 0;
        margin: 0;
        display: flex;
        align-items: center;
        justify-content: center;

        &:hover {
          background: rgba(255, 255, 255, 0.2);
        }
      }

      button[disabled] {
        display: none;
      }
    }

    .top-bar {
      z-index: 10;
      position: absolute;
      top: 20px;
      left: 50%;
      transform: translateX(-50%);
      display: flex;
      gap: 20px;
    }

    .select-container {
      display: flex;
      align-items: center;
      gap: 10px;
      color: white;
      font-family: sans-serif;
      background: rgba(255, 255, 255, 0.1);
      padding: 8px 12px;
      border-radius: 8px;
      border: 1px solid rgba(255, 255, 255, 0.2);
    }

    .select-container label {
      font-size: 14px;
    }

    .select-container select {
      background: rgba(0, 0, 0, 0.3);
      color: white;
      border: 1px solid rgba(255, 255, 255, 0.2);
      border-radius: 4px;
      padding: 4px 8px;
      outline: none;
      cursor: pointer;
    }

    .system-prompt-container {
      position: absolute;
      top: 80px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 10;
      display: flex;
      flex-direction: column;
      gap: 5px;
      width: 80%;
      max-width: 600px;
    }

    .system-prompt-container label {
      color: white;
      font-family: sans-serif;
      font-size: 14px;
    }

    .system-prompt-container textarea {
      background: rgba(0, 0, 0, 0.3);
      color: white;
      border: 1px solid rgba(255, 255, 255, 0.2);
      border-radius: 8px;
      padding: 8px 12px;
      outline: none;
      font-family: sans-serif;
      resize: vertical;
      min-height: 40px;
      flex-grow: 1;
    }

    .apply-btn {
      background: rgba(255, 255, 255, 0.1);
      color: white;
      border: 1px solid rgba(255, 255, 255, 0.2);
      border-radius: 8px;
      padding: 0 16px;
      cursor: pointer;
      font-family: sans-serif;
      white-space: nowrap;
    }

    .apply-btn:hover {
      background: rgba(255, 255, 255, 0.2);
    }
  `;

  constructor() {
    super();
    this.initClient();
  }

  private initAudio() {
    this.nextStartTime = this.outputAudioContext.currentTime;
  }

  private async initClient() {
    this.initAudio();

    this.client = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
    });

    this.outputNode.connect(this.outputAudioContext.destination);

    this.initSession();
  }

  private async getSentiment(text: string): Promise<number> {
    try {
      const response = await this.client.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: `Analyze the sentiment of the following text and return ONLY a single number ranging from -1 (extremely negative) to 1 (extremely positive). Do not provide any explanation or other text. TEXT: "${text}"`,
      });

      const score = parseFloat(response.text.trim());
      if (!isNaN(score) && score >= -1 && score <= 1) {
        return score;
      }
      console.warn('Could not parse sentiment score:', response.text);
      return 0;
    } catch (e) {
      console.error('Sentiment analysis request failed:', e);
      return 0;
    }
  }

  private async analyzeAndStoreSentiment(text: string) {
    if (!text || text.trim().length === 0) {
      return;
    }

    const score = await this.getSentiment(text);

    this.sentimentHistory.push(score);
    // Keep the history to a reasonable size for a moving average
    if (this.sentimentHistory.length > 10) {
      this.sentimentHistory.shift();
    }

    const averageScore =
      this.sentimentHistory.reduce((a, b) => a + b, 0) /
      this.sentimentHistory.length;

    this.sentimentScore = averageScore;
  }

  private async initSession() {
    const model = this.selectedModel;

    try {
      this.session = await this.client.live.connect({
        model: model,
        callbacks: {
          onopen: () => {
            this.updateStatus('Opened');
          },
          onmessage: async (message: LiveServerMessage) => {
            // FIX: Correctly access user content from `message.serverContent.userTurn`.
            if (message.serverContent?.userTurn?.parts) {
              const userText = message.serverContent.userTurn.parts
                .filter((p) => p.text)
                .map((p) => p.text)
                .join(' ');
              if (userText) {
                this.analyzeAndStoreSentiment(userText);
              }
            }

            if (message.serverContent?.modelTurn?.parts) {
              for (const part of message.serverContent.modelTurn.parts) {
                if (part.text) {
                  this.analyzeAndStoreSentiment(part.text);
                }

                if (part.inlineData) {
                  const audio = part.inlineData;
                  this.nextStartTime = Math.max(
                    this.nextStartTime,
                    this.outputAudioContext.currentTime,
                  );

                  const audioBuffer = await decodeAudioData(
                    decode(audio.data),
                    this.outputAudioContext,
                    24000,
                    1,
                  );
                  const source = this.outputAudioContext.createBufferSource();
                  source.buffer = audioBuffer;
                  source.connect(this.outputNode);
                  source.addEventListener('ended', () => {
                    this.sources.delete(source);
                  });

                  source.start(this.nextStartTime);
                  this.nextStartTime = this.nextStartTime + audioBuffer.duration;
                  this.sources.add(source);
                }
              }
            }

            const interrupted = message.serverContent?.interrupted;
            if (interrupted) {
              for (const source of this.sources.values()) {
                source.stop();
                this.sources.delete(source);
              }
              this.nextStartTime = 0;
            }
          },
          onerror: (e: ErrorEvent) => {
            this.updateError(e.message);
          },
          onclose: (e: CloseEvent) => {
            this.updateStatus('Close:' + e.reason);
          },
        },
        config: {
          responseModalities: [Modality.AUDIO, Modality.TEXT],
          speechConfig: {
            voiceConfig: {prebuiltVoiceConfig: {voiceName: this.selectedVoice}},
          },
          systemInstruction: {
            parts: [{text: this.systemPrompt}]
          }
        },
      });
    } catch (e) {
      console.error(e);
    }
  }

  private updateStatus(msg: string) {
    this.status = msg;
  }

  private updateError(msg: string) {
    this.error = msg;
  }

  private async startRecording() {
    if (this.isRecording) {
      return;
    }

    this.inputAudioContext.resume();

    this.updateStatus('Requesting microphone access...');

    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false,
      });

      this.updateStatus('Microphone access granted. Starting capture...');

      this.sourceNode = this.inputAudioContext.createMediaStreamSource(
        this.mediaStream,
      );
      this.sourceNode.connect(this.inputNode);

      const bufferSize = 256;
      this.scriptProcessorNode = this.inputAudioContext.createScriptProcessor(
        bufferSize,
        1,
        1,
      );

      this.scriptProcessorNode.onaudioprocess = (audioProcessingEvent) => {
        if (!this.isRecording) return;

        const inputBuffer = audioProcessingEvent.inputBuffer;
        const pcmData = inputBuffer.getChannelData(0);

        this.session.sendRealtimeInput({media: createBlob(pcmData)});
      };

      this.sourceNode.connect(this.scriptProcessorNode);
      this.scriptProcessorNode.connect(this.inputAudioContext.destination);

      this.isRecording = true;
      this.updateStatus('🔴 Recording... Capturing PCM chunks.');
    } catch (err) {
      console.error('Error starting recording:', err);
      this.updateStatus(`Error: ${err.message}`);
      this.stopRecording();
    }
  }

  private stopRecording() {
    if (!this.isRecording && !this.mediaStream && !this.inputAudioContext)
      return;

    this.updateStatus('Stopping recording...');

    this.isRecording = false;

    if (this.scriptProcessorNode && this.sourceNode && this.inputAudioContext) {
      this.scriptProcessorNode.disconnect();
      this.sourceNode.disconnect();
    }

    this.scriptProcessorNode = null;
    this.sourceNode = null;

    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((track) => track.stop());
      this.mediaStream = null;
    }

    this.updateStatus('Recording stopped. Click Start to begin again.');
  }

  private reset() {
    this.session?.close();
    this.initSession();
    this.updateStatus('Session cleared.');
  }

  private onVisualizerChange(e: Event) {
    this.visualizer = (e.target as HTMLSelectElement).value;
  }

  private onModelChange(e: Event) {
    this.selectedModel = (e.target as HTMLSelectElement).value;
    this.reset();
  }

  private onVoiceChange(e: Event) {
    this.selectedVoice = (e.target as HTMLSelectElement).value;
    this.reset();
  }

  private onSystemPromptChange(e: Event) {
    this.systemPrompt = (e.target as HTMLTextAreaElement).value;
  }

  private renderVisualizer() {
    switch (this.visualizer) {
      case '3D Sphere':
        return html`<gdm-live-audio-visuals-3d
          .inputNode=${this.inputNode}
          .outputNode=${this.outputNode}
          .sentimentScore=${this.sentimentScore}
        ></gdm-live-audio-visuals-3d>`;
      case 'Frequency Bars':
        return html`<gdm-live-audio-visuals
          .inputNode=${this.inputNode}
          .outputNode=${this.outputNode}
          .sentimentScore=${this.sentimentScore}
        ></gdm-live-audio-visuals>`;
      case 'Pulsing Circle':
        return html`<gdm-live-audio-visuals-circle
          .inputNode=${this.inputNode}
          .outputNode=${this.outputNode}
          .sentimentScore=${this.sentimentScore}
        ></gdm-live-audio-visuals-circle>`;
      default:
        return html`<gdm-live-audio-visuals-3d
          .inputNode=${this.inputNode}
          .outputNode=${this.outputNode}
          .sentimentScore=${this.sentimentScore}
        ></gdm-live-audio-visuals-3d>`;
    }
  }

  render() {
    return html`
      <div>
        <div class="top-bar">
          <div class="select-container">
            <label for="visualizer-picker">Visualizer:</label>
            <select
              id="visualizer-picker"
              @change=${this.onVisualizerChange}
              aria-label="Select a visualizer">
              <option
                value="3D Sphere"
                ?selected=${this.visualizer === '3D Sphere'}>
                3D Sphere
              </option>
              <option
                value="Frequency Bars"
                ?selected=${this.visualizer === 'Frequency Bars'}>
                Frequency Bars
              </option>
              <option
                value="Pulsing Circle"
                ?selected=${this.visualizer === 'Pulsing Circle'}>
                Pulsing Circle
              </option>
            </select>
          </div>
          <div class="select-container">
            <label for="model-picker">Model:</label>
            <select
              id="model-picker"
              @change=${this.onModelChange}
              aria-label="Select a model">
              <option
                value="gemini-2.5-flash-native-audio-preview-12-2025"
                ?selected=${this.selectedModel === 'gemini-2.5-flash-native-audio-preview-12-2025'}>
                gemini-2.5-flash-native-audio-preview-12-2025
              </option>
              <option
                value="gemini-2.5-flash-native-audio-preview-09-2025"
                ?selected=${this.selectedModel === 'gemini-2.5-flash-native-audio-preview-09-2025'}>
                gemini-2.5-flash-native-audio-preview-09-2025
              </option>
              <option
                value="gemini-2.0-flash"
                ?selected=${this.selectedModel === 'gemini-2.0-flash'}>
                gemini-2.0-flash
              </option>
              <option
                value="gemini-2.0-flash-exp"
                ?selected=${this.selectedModel === 'gemini-2.0-flash-exp'}>
                gemini-2.0-flash-exp
              </option>
            </select>
          </div>
          <div class="select-container">
            <label for="voice-picker">Voice:</label>
            <select
              id="voice-picker"
              @change=${this.onVoiceChange}
              aria-label="Select a voice">
              <option value="Puck" ?selected=${this.selectedVoice === 'Puck'}>Puck</option>
              <option value="Charon" ?selected=${this.selectedVoice === 'Charon'}>Charon</option>
              <option value="Kore" ?selected=${this.selectedVoice === 'Kore'}>Kore</option>
              <option value="Fenrir" ?selected=${this.selectedVoice === 'Fenrir'}>Fenrir</option>
              <option value="Zephyr" ?selected=${this.selectedVoice === 'Zephyr'}>Zephyr</option>
            </select>
          </div>
        </div>
        <div class="system-prompt-container">
          <label for="system-prompt">System Prompt (Voice Characteristics):</label>
          <div style="display: flex; gap: 10px;">
            <textarea
              id="system-prompt"
              .value=${this.systemPrompt}
              @input=${this.onSystemPromptChange}
              placeholder="e.g. You are a helpful assistant. Speak with a pirate accent."
            ></textarea>
            <button @click=${this.reset} class="apply-btn">Apply</button>
          </div>
        </div>
        <div class="controls">
          <button
            id="resetButton"
            @click=${this.reset}
            ?disabled=${this.isRecording}
            aria-label="Reset Session">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              height="40px"
              viewBox="0 -960 960 960"
              width="40px"
              fill="#ffffff">
              <path
                d="M480-160q-134 0-227-93t-93-227q0-134 93-227t227-93q69 0 132 28.5T720-690v-110h80v280H520v-80h168q-32-56-87.5-88T480-720q-100 0-170 70t-70 170q0 100 70 170t170 70q77 0 139-44t87-116h84q-28 106-114 173t-196 67Z" />
            </svg>
          </button>
          <button
            id="startButton"
            @click=${this.startRecording}
            ?disabled=${this.isRecording}
            aria-label="Start Recording">
            <svg
              viewBox="0 0 100 100"
              width="32px"
              height="32px"
              fill="#c80000"
              xmlns="http://www.w3.org/2000/svg">
              <circle cx="50" cy="50" r="50" />
            </svg>
          </button>
          <button
            id="stopButton"
            @click=${this.stopRecording}
            ?disabled=${!this.isRecording}
            aria-label="Stop Recording">
            <svg
              viewBox="0 0 100 100"
              width="32px"
              height="32px"
              fill="#000000"
              xmlns="http://www.w3.org/2000/svg">
              <rect x="0" y="0" width="100" height="100" rx="15" />
            </svg>
          </button>
        </div>

        <div id="status">${this.error || this.status}</div>
        ${this.renderVisualizer()}
      </div>
    `;
  }
}