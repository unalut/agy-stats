/**
 * @fileoverview Minimal, zero-dependency Protobuf wire-format decoder.
 * All reads are bounds-checked against slice end offsets to guarantee safety
 * against truncated or evolving binary records.
 */

const textDecoder = new TextDecoder('utf-8', { fatal: false });

export function toUint8Array(raw) {
  if (!raw) return null;
  if (raw instanceof Uint8Array) return raw;
  if (ArrayBuffer.isView(raw)) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  if (raw instanceof ArrayBuffer) {
    return new Uint8Array(raw);
  }
  return null;
}

export function readVarint(buf, state, end) {
  let result = 0n;
  let shift = 0n;
  while (state.off < end && shift < 70n) {
    const byte = buf[state.off++];
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return result;
    }
    shift += 7n;
  }
  state.off = end;
  return result;
}

export function readUint32(buf, state, end) {
  return Number(BigInt.asUintN(32, readVarint(buf, state, end)));
}

export function readUint64Safe(buf, state, end) {
  const n = Number(BigInt.asUintN(64, readVarint(buf, state, end)));
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export function readInt64Signed(buf, state, end) {
  return Number(BigInt.asIntN(64, readVarint(buf, state, end)));
}

export function readSubEnd(buf, state, end) {
  const len = readUint32(buf, state, end);
  if (!Number.isFinite(len) || len < 0) {
    state.off = end;
    return end;
  }
  const subEnd = state.off + len;
  return subEnd <= end ? subEnd : end;
}

export function readString(buf, state, end) {
  const subEnd = readSubEnd(buf, state, end);
  const start = state.off;
  state.off = subEnd;
  if (subEnd <= start) return '';
  return textDecoder.decode(buf.subarray(start, subEnd));
}

export function skipField(buf, state, wireType, end) {
  if (wireType === 0) {
    readVarint(buf, state, end);
  } else if (wireType === 1) {
    state.off = Math.min(end, state.off + 8);
  } else if (wireType === 2) {
    state.off = readSubEnd(buf, state, end);
  } else if (wireType === 5) {
    state.off = Math.min(end, state.off + 4);
  } else {
    state.off = end;
  }
}

export function decodeMapStringEntry(buf, state, end) {
  let key = '';
  let value = '';
  while (state.off < end) {
    const tag = readUint32(buf, state, end);
    const fn = tag >>> 3;
    const wt = tag & 7;
    if (fn === 1 && wt === 2) {
      key = readString(buf, state, end);
    } else if (fn === 2 && wt === 2) {
      value = readString(buf, state, end);
    } else {
      skipField(buf, state, wt, end);
    }
  }
  state.off = end;
  return [key, value];
}

export function decodeTimestampMs(buf, state, end) {
  let seconds = 0;
  let nanos = 0;
  while (state.off < end) {
    const tag = readUint32(buf, state, end);
    const fn = tag >>> 3;
    const wt = tag & 7;
    if (fn === 1 && wt === 0) {
      seconds = readInt64Signed(buf, state, end);
    } else if (fn === 2 && wt === 0) {
      nanos = readInt64Signed(buf, state, end);
    } else {
      skipField(buf, state, wt, end);
    }
  }
  state.off = end;
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  const ms = seconds * 1000 + nanos / 1e6;
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

export function decodeDurationSec(buf, state, end) {
  let seconds = 0;
  let nanos = 0;
  let sawAny = false;
  while (state.off < end) {
    const tag = readUint32(buf, state, end);
    const fn = tag >>> 3;
    const wt = tag & 7;
    if (fn === 1 && wt === 0) {
      seconds = readInt64Signed(buf, state, end);
      sawAny = true;
    } else if (fn === 2 && wt === 0) {
      nanos = readInt64Signed(buf, state, end);
      sawAny = true;
    } else {
      skipField(buf, state, wt, end);
    }
  }
  state.off = end;
  if (!sawAny) return null;
  const total = seconds + nanos / 1e9;
  return Number.isFinite(total) && total >= 0 ? total : null;
}
