import { REMOTE_LIMITS } from '../../../../shared/remote-control.js';
import type { RemotePeerOrder, RemotePeerReport } from '../../../../shared/remote-direct';
import { decodeRelayFrame, encodeRelayFrame, RelayFrame } from '../../../../shared/remote-link.js';
import { peerOperations } from './peer-operation-diagnostics';
import { paced, PhonePictures, PictureSender, type PictureName, type PicturePhone, type PictureSource } from './remote-pictures';

// Phones that are connected straight to this computer: one connection each, with a data channel for all they say
// and two pictures without sound. The page that draws Program runs this, so nothing in here may throw into it,
// hold it up, or keep a picture alive that nobody looks at. The station's half is backend/src/remote/direct.ts.

/** Far more than a phone ever sends. */
const MESSAGES = 600, WITHIN_MS = 10_000, MESSAGE_BYTES = 64 * 1024;
/** A phone this far behind is stuck. Starting again costs it a second. */
const BACKLOG = 4 * 1024 * 1024;
/** How long a connection may take to come about, and to come back once it was lost. */
const LOST_MS = 30_000;
/** The station's word for: a newer engine page took over. */
const REPLACED = 4001;
/** Chrome allows this page 500 connections, and counts closed ones too until it tidies up, which can take minutes.
 * The other half is for Studio's own screens and windows. */
const COUNTED = 250;
/** How long a connection's encoders get to finish before it closes, and the pause between two that close. */
const IDLE_MS = 2000, APART_MS = 50;
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
/** The phone reaches this computer at its own address. Behind a router only phones inside the building can. Its word
 * alone would let any phone take what a live stream needs. */
const near = (pc: RTCPeerConnection) => pc.sctp?.transport.iceTransport.getSelectedCandidatePair()?.local?.type === 'host';

interface Phone extends PicturePhone {
  id: number; pc: RTCPeerConnection; channel: RTCDataChannel;
  /** Its link allows the scenes. It says that it is inside the building. */
  tiles: boolean; says: boolean;
  /** When it last had no connection, or began to look for one again. */
  lostAt: number;
  /** The newest offer. */
  u: number;
  /** When its last messages came. */
  times: number[];
}

export class RemotePeers {
  private readonly phones = new Map<number, Phone>();
  private readonly pictures: PhonePictures;
  private readonly codecs = RTCRtpSender.getCapabilities('video')?.codecs.filter(codec => /^video\/(vp8|rtx)$/i.test(codec.mimeType)) ?? [];
  private socket: WebSocket | null = null;
  private retry: number | undefined;
  private backoff = 250;
  private timer: number | undefined;
  /** Phones that came, and that the browser hasn't thrown away yet. */
  private counted = 0;
  private readonly thrownAway = new FinalizationRegistry(() => { this.counted--; });
  /** Connections that are over, closing one after the other. */
  private closing: Promise<unknown> = Promise.resolve();
  constructor(source: PictureSource) {
    this.pictures = new PhonePictures(source);
    // Every phone can show VP8. Without it the station never hears of this page, and phones stay on the relay.
    if (!this.codecs.some(codec => /vp8$/i.test(codec.mimeType))) { console.error('[remote] This browser can’t send VP8, so phones can’t connect directly.'); return; }
    this.connect();
    this.timer = window.setInterval(() => this.attempt(null, () => this.look()), 1000);
  }
  /** A phone looks at this capture, or did a moment ago, so it must not be released. */
  uses(output: string) { return this.pictures.uses(output); }
  get diagnostic() { return { phones: this.phones.size, withPictures: this.seated, rest: this.pictures.rest, station: this.socket?.readyState === WebSocket.OPEN }; }
  close() {
    clearInterval(this.timer); clearTimeout(this.retry);
    if (this.socket) { this.socket.onclose = null; this.socket.close(); }
    this.leave();
    this.attempt(null, () => this.pictures.close());
  }

  private connect() {
    const socket = this.socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/studio/remote`);
    socket.binaryType = 'arraybuffer';
    socket.onopen = () => { this.backoff = 250; if (this.pictures.rest) this.tell({ t: 'rest', rest: this.pictures.rest }); };
    socket.onmessage = event => this.attempt(null, () => this.receive(event.data));
    socket.onclose = event => {
      this.leave();
      if (event.code === REPLACED) return;
      this.retry = window.setTimeout(() => this.connect(), this.backoff); this.backoff = Math.min(this.backoff * 2, 5000);
    };
  }
  private send(data: string | Uint8Array) { if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(data as string | Uint8Array<ArrayBuffer>); }
  private tell(report: RemotePeerReport) { this.send(JSON.stringify(report)); }
  /** What goes wrong ends this phone's connection, and nothing else. */
  private attempt(phone: Phone | null, run: () => unknown) {
    const failed = (error: unknown) => {
      if (phone && !this.phones.has(phone.id)) return;
      // The browser's own words can quote what the phone sent.
      console.error('[remote] Phones:', error instanceof DOMException ? error.name : error);
      if (phone) this.end(phone);
    };
    try { void Promise.resolve(run()).catch(failed); } catch (error) { failed(error); }
  }

  private receive(data: string | ArrayBuffer) {
    if (typeof data !== 'string') {
      const frame = decodeRelayFrame(data), phone = frame && this.phones.get(frame.phone);
      if (!frame || !phone) return;
      if (frame.kind === RelayFrame.CLOSE) this.end(phone, false);
      else this.attempt(phone, () => { if (phone.channel.bufferedAmount > BACKLOG) this.end(phone); else phone.channel.send(frame.payload as Uint8Array<ArrayBuffer>); });
      return;
    }
    const order = JSON.parse(data) as RemotePeerOrder;
    if (order.t === 'open') { this.open(order); return; }
    const phone = this.phones.get(order.phone);
    if (!phone) return;
    switch (order.t) {
      case 'answer': if (order.u === phone.u) this.attempt(phone, () => phone.pc.setRemoteDescription({ type: 'answer', sdp: order.sdp })); break;
      // One that belongs to an older offer is refused. The others decide.
      case 'ice': phone.pc.addIceCandidate(order.candidate).catch(() => {}); break;
      case 'restart': this.attempt(phone, () => { phone.pc.restartIce(); return this.offer(phone); }); break;
      case 'show': phone.shown = order.pictures; this.settle(); break;
      case 'inside': phone.says = order.inside; this.settle(); break;
    }
  }
  private open({ phone: id, tiles, pictures: shown, ice }: Extract<RemotePeerOrder, { t: 'open' }>) {
    if (this.counted >= COUNTED) { this.send(encodeRelayFrame(RelayFrame.CLOSE, id)); return; }
    let pc: RTCPeerConnection;
    try { pc = this.measured(id, 'create-peer', () => new RTCPeerConnection({ iceServers: ice, bundlePolicy: 'max-bundle' })); }
    catch (error) { this.send(encodeRelayFrame(RelayFrame.CLOSE, id)); throw error; }
    const channel = pc.createDataChannel('lumen'); channel.binaryType = 'arraybuffer';
    const phone: Phone = { id, pc, channel, tiles, shown, pictures: [], connected: false, says: false, get inside() { return this.says && near(pc); }, lostAt: performance.now(), u: 0, times: [] };
    this.phones.set(id, phone);
    // Its listeners below keep the phone for as long as the browser keeps the connection.
    this.counted++; this.thrownAway.register(phone, null);
    pc.onicecandidate = ({ candidate }) => { if (candidate?.candidate) this.tell({ t: 'ice', phone: id, candidate: candidate.toJSON() }); };
    pc.onconnectionstatechange = () => this.attempt(phone, () => {
      // 'disconnected' means nothing: mostly it comes back by itself.
      if (pc.connectionState === 'connected') phone.connected = true;
      else if (pc.connectionState === 'failed') { phone.connected = false; phone.lostAt = performance.now(); }
      this.settle();
    });
    channel.onopen = () => this.send(encodeRelayFrame(RelayFrame.OPEN, id));
    channel.onmessage = ({ data }) => this.attempt(phone, () => this.heard(phone, data));
    channel.onclose = () => this.end(phone);
    // A channel of the phone's own would pass every limit in heard(). The remote never makes one.
    pc.ondatachannel = () => this.end(phone);
    this.attempt(phone, () => { this.seat(phone); return this.offer(phone); });
  }
  private async offer(phone: Phone) {
    const { pc, pictures } = phone, u = ++phone.u;
    phone.lostAt = performance.now();
    const { sdp = '' } = await pc.createOffer();
    if (u !== phone.u) return;
    await pc.setLocalDescription({ type: 'offer', sdp });
    const carries = (name: PictureName) => pictures.some(picture => picture.name === name);
    if (u === phone.u) this.tell({ t: 'offer', phone: phone.id, u, sdp, pictures: { program: carries('program'), scenes: carries('scenes') }, full: !pictures.length });
  }
  private heard(phone: Phone, data: unknown) {
    const now = performance.now(); phone.times.push(now);
    const flood = phone.times.length > MESSAGES && now - phone.times.shift()! < WITHIN_MS;
    if (flood || !(data instanceof ArrayBuffer) || data.byteLength > MESSAGE_BYTES) this.end(phone);
    else this.send(encodeRelayFrame(RelayFrame.DATA, phone.id, new Uint8Array(data)));
  }

  private get seated() { return [...this.phones.values()].filter(phone => phone.pictures.length).length; }
  /** The phone that has waited longest for its pictures. */
  private get waiting() { return [...this.phones.values()].find(phone => !phone.pictures.length); }
  /** Gives a phone its pictures when it is next and there is a place. The first in its offer is Program, the second the scenes. */
  private seat(phone: Phone) {
    if (phone !== this.waiting || this.seated >= REMOTE_LIMITS.pictures) return false;
    for (const name of phone.tiles ? ['program', 'scenes'] as const : ['program'] as const) {
      const transceiver = phone.pc.addTransceiver('video', { direction: 'sendonly', sendEncodings: [{ active: false }] });
      transceiver.setCodecPreferences(this.codecs);
      phone.pictures.push(new PictureSender(name, transceiver.sender, () => this.pictures.track(name), error => this.attempt(phone, () => { throw error; })));
    }
    return true;
  }
  private measured<T>(id: number, operation: string, run: () => T) { return peerOperations.measure({ peerId: `phone:${id}`, key: 'remote' }, operation, run); }
  /** Nothing is heard from this phone any more, and its pictures go off. Closing the connection comes later: the whole
   * page, Program too, stands still until encoders that are at work have finished, half a second on a busy computer. */
  private finish(phone: Phone) {
    this.phones.delete(phone.id);
    // Drops an offer that is still being made.
    phone.u++;
    phone.channel.onmessage = null; phone.channel.close();
    for (const picture of phone.pictures) picture.stop();
    const idle = pause(IDLE_MS);
    this.closing = this.closing.then(() => idle).then(() => { this.attempt(null, () => this.measured(phone.id, 'close-peer', () => phone.pc.close())); return pause(APART_MS); });
  }
  private end(phone: Phone, tell = true) {
    if (!this.phones.has(phone.id)) return;
    this.finish(phone);
    if (tell) this.send(encodeRelayFrame(RelayFrame.CLOSE, phone.id));
  }
  /** The station is gone, and nobody else can end these connections. */
  private leave() { for (const phone of [...this.phones.values()]) this.finish(phone); }

  private look() {
    const now = performance.now();
    for (const phone of [...this.phones.values()]) if (!phone.connected && now - phone.lostAt > LOST_MS) this.end(phone);
    // Not at the moment a place comes free: often everybody leaves together.
    const next = this.waiting;
    if (next) this.attempt(next, () => this.seat(next) ? this.offer(next) : undefined);
    if (this.pictures.measure()) this.tell({ t: 'rest', rest: this.pictures.rest });
    this.settle();
  }
  private readonly settle = paced(() => this.attempt(null, () => this.pictures.settle([...this.phones.values()], performance.now())));
}
