/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
/* tslint:disable */

import {LitElement, css, html} from 'lit';
import {customElement, property} from 'lit/decorators.js';
import {Analyser} from './analyser';

@customElement('gdm-live-audio-visuals-circle')
export class GdmLiveAudioVisualsCircle extends LitElement {
  private inputAnalyser: Analyser;
  private outputAnalyser: Analyser;

  @property({type: Number}) sentimentScore = 0;

  private _outputNode: AudioNode;

  @property()
  set outputNode(node: AudioNode) {
    this._outputNode = node;
    this.outputAnalyser = new Analyser(this._outputNode);
  }

  get outputNode() {
    return this._outputNode;
  }

  private _inputNode: AudioNode;

  @property()
  set inputNode(node: AudioNode) {
    this._inputNode = node;
    this.inputAnalyser = new Analyser(this._inputNode);
  }

  get inputNode() {
    return this._inputNode;
  }

  static styles = css`
    :host {
      display: flex;
      justify-content: center;
      align-items: center;
      width: 100%;
      height: 100%;
      position: absolute;
      inset: 0;
      background-color: var(--background-color, #100c14);
      transition: background-color 0.5s ease-in-out;
    }
    svg {
      width: 80vmin;
      height: 80vmin;
      filter: drop-shadow(0 0 10px rgba(100, 150, 255, 0.5));
    }
    .pulse-circle {
      transition: all 0.05s ease-out;
      stroke-width: 2;
    }
  `;

  updated(changedProperties: Map<string, any>) {
    if (changedProperties.has('sentimentScore')) {
      const hue = ((this.sentimentScore + 1) / 2) * 120;
      this.style.setProperty('--background-color', `hsl(${hue}, 50%, 7%)`);
    }
  }

  connectedCallback() {
    super.connectedCallback();
    requestAnimationFrame(() => this.visualize());
  }

  private getAverageVolume(data: Uint8Array) {
    return (
      data.reduce((sum, value) => sum + value, 0) / data.length / 255
    );
  }

  private visualize() {
    if (this.inputAnalyser && this.outputAnalyser) {
      this.inputAnalyser.update();
      this.outputAnalyser.update();

      const inputVolume = this.getAverageVolume(this.inputAnalyser.data);
      const outputVolume = this.getAverageVolume(this.outputAnalyser.data);

      const circle = this.shadowRoot?.querySelector(
        '.pulse-circle',
      ) as SVGCircleElement;
      if (circle) {
        const baseRadius = 35;
        const radius = baseRadius + outputVolume * 15;
        circle.setAttribute('r', `${radius}`);

        const hue = 240 - inputVolume * 120; // from blue to purple/red
        const color = `hsl(${hue}, 80%, 60%)`;
        circle.setAttribute('stroke', color);
        circle.setAttribute('fill', color);
        circle.setAttribute('fill-opacity', `${Math.min(0.4, outputVolume * 2)}`);
      }
    }
    requestAnimationFrame(() => this.visualize());
  }

  render() {
    return html`
      <svg viewBox="0 0 100 100">
        <circle
          class="pulse-circle"
          cx="50"
          cy="50"
          r="35"
          stroke="hsl(240, 80%, 60%)"
          fill="hsla(240, 80%, 60%, 0.2)" />
      </svg>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'gdm-live-audio-visuals-circle': GdmLiveAudioVisualsCircle;
  }
}
