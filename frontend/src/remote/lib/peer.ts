import type { StationMessage } from '../../../../shared/remote-control';
import { RemotePipe } from '../../../../shared/remote-link.js';
import type { Via } from './attempts';
import { readCandidate, type End } from './inside';
import type { PictureName } from './pictures';

type Offer = Extract<StationMessage, { t: 'rtc-offer' }>;
export interface PeerWays {
  answer(u: number, sdp: string): void;
  candidate(candidate: RTCIceCandidateInit): void;
  pipe(pipe: RemotePipe): void;
  picture(name: PictureName, track: MediaStreamTrack): void;
  connected(): void;
  /** The browser gave up on it, or lost the socket it used. */
  failed(): void;
  /** The computer closed its end. */
  ended(): void;
}

/** One direct connection to Studio's engine page, which has the pictures. The page offers and the phone answers. */
export class Peer {
  /** This phone's addresses, as far as the browser tells them. */
  readonly own: string[] = [];
  /** The computer's addresses by kind and port. Safari says only those two about the one it uses. */
  private readonly theirs = new Map<string, string>();
  private readonly pc: RTCPeerConnection;
  private readonly receivers: Partial<Record<PictureName, RTCRtpReceiver>> = {};
  /** Everything about offers and addresses, one after the other, as it came. */
  private work: Promise<void> = Promise.resolve();
  private pipe: RemotePipe | null = null;
  private over = false;
  /** Throws where the browser has no direct connections, for example in an iPhone's Lockdown Mode. */
  constructor(private readonly via: Via, ice: RTCIceServer[], private readonly ways: PeerWays) {
    const pc = this.pc = new RTCPeerConnection({ iceServers: ice, bundlePolicy: 'max-bundle' });
    pc.onicecandidate = ({ candidate }) => {
      const read = candidate && readCandidate(candidate.candidate);
      if (!read) return;
      this.own.push(read.address);
      // TCP leads nowhere here. With `internet` neither side may touch a local address.
      if (read.udp && (via === 'any' || read.type !== 'host')) ways.candidate(candidate.toJSON());
    };
    // Android closes the socket for everything when the first packet goes to an address in the building that it doesn't allow.
    pc.onicecandidateerror = ({ errorText }) => { if (/socket was closed/i.test(errorText)) this.fail(); };
    // 'disconnected' means nothing: mostly it comes back by itself.
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'connected') ways.connected(); else if (pc.connectionState === 'failed') this.fail(); };
    pc.ondatachannel = ({ channel }) => this.listen(channel);
  }
  /** The first offer, one to look for another way, or one that adds pictures. */
  take({ u, sdp, pictures }: Offer) {
    this.next(async () => {
      const { pc, ways } = this;
      await pc.setRemoteDescription({ type: 'offer', sdp });
      const names = [...pictures.program ? ['program' as const] : [], ...pictures.scenes ? ['tiles' as const] : []];
      // In the order of the offer: Program is always the first video.
      pc.getTransceivers().filter(({ receiver }) => receiver.track.kind === 'video').forEach(({ receiver }, index) => {
        const name = names[index];
        if (name && this.receivers[name] !== receiver) { this.receivers[name] = receiver; ways.picture(name, receiver.track); }
      });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      ways.answer(u, answer.sdp!);
    }, () => this.fail());
  }
  add(candidate: RTCIceCandidateInit) {
    const read = readCandidate(candidate.candidate ?? '');
    if (this.via === 'internet' && read?.type === 'host') return;
    if (read) this.theirs.set(`${read.type} ${read.port}`, read.address);
    this.next(() => this.pc.addIceCandidate(candidate), () => { /* It belonged to an older offer. The others decide. */ });
  }
  /** Frames decoded so far. */
  async frames(name: PictureName): Promise<number> {
    const stats = await this.receivers[name]?.getStats();
    return [...stats?.values() ?? []].find(report => report.type === 'inbound-rtp')?.framesDecoded ?? 0;
  }
  /** The way it found: the kind of this phone's end, and the computer's end. */
  async path(): Promise<{ here: string; there: End } | null> {
    const stats = await this.pc.getStats(), all = [...stats.values()];
    const chosen = all.find(report => report.type === 'transport' && report.selectedCandidatePairId)?.selectedCandidatePairId;
    const pair = chosen ? stats.get(chosen) : all.find(report => report.type === 'candidate-pair' && report.nominated && report.state === 'succeeded');
    const here = stats.get(pair?.localCandidateId), there = stats.get(pair?.remoteCandidateId);
    if (!here || !there) return null;
    const { candidateType: type, port } = there;
    return { here: here.candidateType, there: { type, address: there.address || this.theirs.get(`${type} ${port}`) || '' } };
  }
  /** The browser says nothing to the data channel's listeners then. */
  close() { this.over = true; this.pc.close(); this.pipe?.ended('closed'); }

  private fail() { if (!this.over) this.ways.failed(); }
  private next(run: () => Promise<void>, failed: () => void) { this.work = this.work.then(() => this.over ? undefined : run()).catch(failed); }
  private listen(channel: RTCDataChannel) {
    channel.binaryType = 'arraybuffer';
    const pipe = this.pipe = new RemotePipe({ send: bytes => { if (channel.readyState === 'open') channel.send(bytes as Uint8Array<ArrayBuffer>); }, close: () => channel.close() });
    channel.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => pipe.received(new Uint8Array(data));
    channel.onclose = () => { pipe.ended('closed'); if (!this.over) this.ways.ended(); };
    channel.onopen = () => this.ways.pipe(pipe);
    if (channel.readyState === 'open') { channel.onopen = null; this.ways.pipe(pipe); }
  }
}
