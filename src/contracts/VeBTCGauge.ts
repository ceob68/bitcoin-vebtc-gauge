import {
    Address,
    Blockchain,
    BytesWriter,
    Calldata,
    NetEvent,
    OP_NET,
    Revert,
} from '@btc-vision/btc-runtime/runtime';
import { StoredMapU256 } from '@btc-vision/btc-runtime/runtime/storage/maps/StoredMapU256';
import { u256 } from '@btc-vision/as-bignum/assembly';

function addrToU256(addr: Address): u256 {
    return u256.fromBytes(changetype<Uint8Array>(addr), true);
}

function u256ToU64(v: u256): u64 {
    const b = v.toBytes();
    let r: u64 = 0;
    for (let i = 0; i < 8; i++) r |= (<u64>b[i]) << (<u64>(i * 8));
    return r;
}

function u256ToAddr(val: u256): Address {
    const bytes = val.toBytes();
    const addr = new Uint8Array(32);
    for (let i = 0; i < 32; i++) addr[i] = bytes[i];
    return changetype<Address>(addr);
}

function compositeKey(addr: Address, id: u32): u256 {
    return u256.add(addrToU256(addr), u256.fromU32(id));
}

const pLockAmount: u16     = Blockchain.nextPointer;
const pLockExpiry: u16     = Blockchain.nextPointer;
const pVePower: u16        = Blockchain.nextPointer;
const pVotesUsed: u16      = Blockchain.nextPointer;
const pGaugeVotes: u16     = Blockchain.nextPointer;
const pUserGaugeVotes: u16 = Blockchain.nextPointer;
const pGaugeBribes: u16    = Blockchain.nextPointer;
const pBribeClaimed: u16   = Blockchain.nextPointer;
const pGaugeCount: u16     = Blockchain.nextPointer;
const pTotalLocked: u16    = Blockchain.nextPointer;

const GLOBAL_KEY: u256 = u256.fromU32(1);
const MAX_LOCK: u256   = u256.fromU32(210240);
const ZERO: u256       = u256.fromU32(0);
const ONE: u256        = u256.fromU32(1);

class LockedEvent extends NetEvent {
    constructor(user: Address, amount: u256, expiry: u256, power: u256) {
        const w = new BytesWriter(128);
        w.writeAddress(user);
        w.writeU256(amount);
        w.writeU256(expiry);
        w.writeU256(power);
        super('Locked', w);
    }
}

class UnlockedEvent extends NetEvent {
    constructor(user: Address, amount: u256) {
        const w = new BytesWriter(64);
        w.writeAddress(user);
        w.writeU256(amount);
        super('Unlocked', w);
    }
}

class VotedEvent extends NetEvent {
    constructor(user: Address, gaugeId: u256, votes: u256) {
        const w = new BytesWriter(96);
        w.writeAddress(user);
        w.writeU256(gaugeId);
        w.writeU256(votes);
        super('Voted', w);
    }
}

class GaugeCreatedEvent extends NetEvent {
    constructor(gaugeId: u256, creator: Address) {
        const w = new BytesWriter(64);
        w.writeU256(gaugeId);
        w.writeAddress(creator);
        super('GaugeCreated', w);
    }
}

class BribedEvent extends NetEvent {
    constructor(gaugeId: u256, amount: u256, briber: Address) {
        const w = new BytesWriter(96);
        w.writeU256(gaugeId);
        w.writeU256(amount);
        w.writeAddress(briber);
        super('Bribed', w);
    }
}

class BribeClaimedEvent extends NetEvent {
    constructor(user: Address, gaugeId: u256, amount: u256) {
        const w = new BytesWriter(96);
        w.writeAddress(user);
        w.writeU256(gaugeId);
        w.writeU256(amount);
        super('BribeClaimed', w);
    }
}

@final
export class VeBTCGauge extends OP_NET {
    private lockAmount: StoredMapU256     = new StoredMapU256(pLockAmount);
    private lockExpiry: StoredMapU256     = new StoredMapU256(pLockExpiry);
    private vePower: StoredMapU256        = new StoredMapU256(pVePower);
    private votesUsed: StoredMapU256      = new StoredMapU256(pVotesUsed);
    private gaugeVotes: StoredMapU256     = new StoredMapU256(pGaugeVotes);
    private userGaugeVotes: StoredMapU256 = new StoredMapU256(pUserGaugeVotes);
    private gaugeBribes: StoredMapU256    = new StoredMapU256(pGaugeBribes);
    private bribeClaimed: StoredMapU256   = new StoredMapU256(pBribeClaimed);
    private gaugeCount: StoredMapU256     = new StoredMapU256(pGaugeCount);
    private totalLocked: StoredMapU256    = new StoredMapU256(pTotalLocked);

    constructor() { super(); }

    public override onDeployment(_calldata: Calldata): void {
        this.gaugeCount.set(GLOBAL_KEY, ZERO);
        this.totalLocked.set(GLOBAL_KEY, ZERO);
    }

    public override execute(method: u32, calldata: Calldata): BytesWriter {
        switch (method) {
            case 0x4C4F434B: return this.lock(calldata);
            case 0x554E4C4B: return this.unlock();
            case 0x564F5445: return this.vote(calldata);
            case 0x43524741: return this.createGauge();
            case 0x42524942: return this.bribe(calldata);
            case 0x434C4149: return this.claimBribes(calldata);
            case 0x47505752: return this.getVotingPower(calldata);
            case 0x47475547: return this.getGaugeInfo(calldata);
            case 0x474C434B: return this.getLockInfo(calldata);
            default: throw new Revert('Unknown method');
        }
    }

    // ── LOCK ──────────────────────────────────────────────────────────────
    private lock(calldata: Calldata): BytesWriter {
        const user: Address = Blockchain.tx.sender;
        const amount: u256  = calldata.readU256();
        const durU256: u256 = calldata.readU256();

        if (u256.eq(amount, ZERO))         throw new Revert('Amount zero');
        if (u256.eq(durU256, ZERO))        throw new Revert('Duration zero');
        if (u256.gt(durU256, MAX_LOCK))    throw new Revert('Duration exceeds max 210240 blocks');

        const userKey = addrToU256(user);
        if (!u256.eq(this.lockAmount.get(userKey), ZERO)) throw new Revert('Already locked');

        const power  = u256.div(u256.mul(amount, durU256), MAX_LOCK);
        const nowU64: u64 = Blockchain.block.number;
        const durU64: u64 = u256ToU64(durU256);
        const expiry = new u256(nowU64 + durU64, 0, 0, 0);

        this.lockAmount.set(userKey, amount);
        this.lockExpiry.set(userKey, expiry);
        this.vePower.set(userKey, power);

        const tot = this.totalLocked.get(GLOBAL_KEY);
        this.totalLocked.set(GLOBAL_KEY, u256.add(tot, amount));

        this.emitEvent(new LockedEvent(user, amount, expiry, power));

        const w = new BytesWriter(32);
        w.writeU256(power);
        return w;
    }

    // ── UNLOCK ────────────────────────────────────────────────────────────
    private unlock(): BytesWriter {
        const user: Address = Blockchain.tx.sender;
        const userKey       = addrToU256(user);

        const amount = this.lockAmount.get(userKey);
        if (u256.eq(amount, ZERO)) throw new Revert('No lock found');

        const expiry = this.lockExpiry.get(userKey);
        const nowU64: u64 = Blockchain.block.number;
        const now    = new u256(nowU64, 0, 0, 0);
        if (u256.gt(expiry, now)) throw new Revert('Lock not expired');

        const tot = this.totalLocked.get(GLOBAL_KEY);
        if (!u256.lt(tot, amount)) {
            this.totalLocked.set(GLOBAL_KEY, u256.sub(tot, amount));
        }

        this.lockAmount.set(userKey, ZERO);
        this.lockExpiry.set(userKey, ZERO);
        this.vePower.set(userKey, ZERO);
        this.votesUsed.set(userKey, ZERO);

        this.emitEvent(new UnlockedEvent(user, amount));

        const w = new BytesWriter(32);
        w.writeU256(amount);
        return w;
    }

    // ── VOTE ──────────────────────────────────────────────────────────────
    private vote(calldata: Calldata): BytesWriter {
        const user: Address     = Blockchain.tx.sender;
        const gaugeIdU256: u256 = calldata.readU256();
        const votes: u256       = calldata.readU256();

        const count = this.gaugeCount.get(GLOBAL_KEY);
        if (u256.eq(gaugeIdU256, ZERO) || u256.gt(gaugeIdU256, count))
            throw new Revert('Invalid gauge');

        const userKey = addrToU256(user);
        const power   = this.vePower.get(userKey);
        if (u256.eq(power, ZERO)) throw new Revert('No voting power');

        const used      = this.votesUsed.get(userKey);
        const available = u256.sub(power, used);
        if (u256.gt(votes, available)) throw new Revert('Exceeds voting power');

        const gaugeId = <u32>u256ToU64(gaugeIdU256);
        const cKey    = compositeKey(user, gaugeId);

        this.votesUsed.set(userKey, u256.add(used, votes));
        this.userGaugeVotes.set(cKey, u256.add(this.userGaugeVotes.get(cKey), votes));
        this.gaugeVotes.set(gaugeIdU256, u256.add(this.gaugeVotes.get(gaugeIdU256), votes));

        this.emitEvent(new VotedEvent(user, gaugeIdU256, votes));

        const w = new BytesWriter(32);
        w.writeU256(votes);
        return w;
    }

    // ── CREATE GAUGE ──────────────────────────────────────────────────────
    private createGauge(): BytesWriter {
        const creator: Address = Blockchain.tx.sender;
        const current          = this.gaugeCount.get(GLOBAL_KEY);
        const newId            = u256.add(current, ONE);
        this.gaugeCount.set(GLOBAL_KEY, newId);

        this.emitEvent(new GaugeCreatedEvent(newId, creator));

        const w = new BytesWriter(32);
        w.writeU256(newId);
        return w;
    }

    // ── BRIBE ─────────────────────────────────────────────────────────────
    private bribe(calldata: Calldata): BytesWriter {
        const gaugeIdU256: u256 = calldata.readU256();
        const amount: u256      = calldata.readU256();
        const briber: Address   = Blockchain.tx.sender;

        if (u256.eq(amount, ZERO)) throw new Revert('Zero bribe');

        const count = this.gaugeCount.get(GLOBAL_KEY);
        if (u256.eq(gaugeIdU256, ZERO) || u256.gt(gaugeIdU256, count))
            throw new Revert('Invalid gauge');

        const prev  = this.gaugeBribes.get(gaugeIdU256);
        const total = u256.add(prev, amount);
        this.gaugeBribes.set(gaugeIdU256, total);

        this.emitEvent(new BribedEvent(gaugeIdU256, amount, briber));

        const w = new BytesWriter(32);
        w.writeU256(total);
        return w;
    }

    // ── CLAIM BRIBES ──────────────────────────────────────────────────────
    private claimBribes(calldata: Calldata): BytesWriter {
        const user: Address     = Blockchain.tx.sender;
        const gaugeIdU256: u256 = calldata.readU256();

        const count = this.gaugeCount.get(GLOBAL_KEY);
        if (u256.eq(gaugeIdU256, ZERO) || u256.gt(gaugeIdU256, count))
            throw new Revert('Invalid gauge');

        const gaugeId   = <u32>u256ToU64(gaugeIdU256);
        const cKey      = compositeKey(user, gaugeId);
        const userVotes = this.userGaugeVotes.get(cKey);
        if (u256.eq(userVotes, ZERO)) throw new Revert('No votes in gauge');

        const claimed = this.bribeClaimed.get(cKey);
        if (!u256.eq(claimed, ZERO)) throw new Revert('Already claimed');

        const totalVotes  = this.gaugeVotes.get(gaugeIdU256);
        const totalBribes = this.gaugeBribes.get(gaugeIdU256);
        if (u256.eq(totalVotes, ZERO) || u256.eq(totalBribes, ZERO))
            throw new Revert('Nothing to claim');

        const claimable = u256.div(u256.mul(totalBribes, userVotes), totalVotes);
        this.bribeClaimed.set(cKey, ONE);

        this.emitEvent(new BribeClaimedEvent(user, gaugeIdU256, claimable));

        const w = new BytesWriter(32);
        w.writeU256(claimable);
        return w;
    }

    // ── VIEWS ─────────────────────────────────────────────────────────────
    private getVotingPower(calldata: Calldata): BytesWriter {
        const target: Address = calldata.readAddress();
        const userKey         = addrToU256(target);

        const w = new BytesWriter(160);
        w.writeU256(this.vePower.get(userKey));
        w.writeU256(this.votesUsed.get(userKey));
        w.writeU256(this.lockAmount.get(userKey));
        w.writeU256(this.lockExpiry.get(userKey));
        w.writeU256(this.totalLocked.get(GLOBAL_KEY));
        return w;
    }

    private getGaugeInfo(calldata: Calldata): BytesWriter {
        const gaugeIdU256: u256 = calldata.readU256();

        const w = new BytesWriter(96);
        w.writeU256(this.gaugeVotes.get(gaugeIdU256));
        w.writeU256(this.gaugeBribes.get(gaugeIdU256));
        w.writeU256(this.gaugeCount.get(GLOBAL_KEY));
        return w;
    }

    private getLockInfo(calldata: Calldata): BytesWriter {
        const target: Address = calldata.readAddress();
        const userKey         = addrToU256(target);

        const w = new BytesWriter(128);
        w.writeU256(this.lockAmount.get(userKey));
        w.writeU256(this.lockExpiry.get(userKey));
        w.writeU256(this.vePower.get(userKey));
        w.writeU256(this.votesUsed.get(userKey));
        return w;
    }
}
