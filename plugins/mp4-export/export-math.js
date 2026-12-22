"use strict";

const MP4_FORMAT = "mp4_h264";
const SAMPLE_RATE = 48000;

// RangeError also covers "Maximum call stack size exceeded" and invalid
// arguments, which are program errors; report those as they are.
function isMemoryError(error) {
  const message = error?.message || "";
  if (/call stack/i.test(message)) return false;
  return error?.name === "QuotaExceededError" ||
    (error instanceof RangeError || error?.name === "RangeError") && /array buffer|array length|allocation|memory/i.test(message) ||
    /out of memory|allocation failed|memory allocation|cannot enlarge memory/i.test(message);
}

function isMp4(params) {
  return params?.format === MP4_FORMAT;
}

function frameTiming(index, rate) {
  const timestamp = Math.round(index * 1000000 / rate);
  return { timestamp, duration: Math.round((index + 1) * 1000000 / rate) - timestamp };
}

function frameCount(length) {
  if (!Number.isFinite(length) || length <= 0) throw new Error("The project has no frames to export.");
  return Math.ceil(length);
}

function projectFrame(index, start, projectRate, outputRate) {
  return start + index * projectRate / outputRate;
}

function evenDimension(size) {
  if (!Number.isInteger(size) || size < 1) throw new Error("MP4 needs a positive output size.");
  return size + size % 2;
}

function videoBitrate(params, profiles) {
  const profile = profiles[params.quality] || profiles[2];
  const scale = [1, 2, 4, 8].includes(params.bitrateScale) ? params.bitrateScale : 1;
  return Math.round(params.width / 640 * (params.height / 360) * 1000000 *
    (params.rate > 30 ? 1.5 : 1) * profile.bitrate * scale);
}

function formatRate(bits) {
  if (!(bits > 0)) return "0 Mbps";
  const unit = bits >= 1e6 ? [1e5, "Mbps"] : [1e2, "kbps"];
  const value = Math.round(bits / unit[0]) / 10;
  return (Number.isInteger(value) ? value : value.toFixed(1)) + " " + unit[1];
}

// H.264 encoders treat the bitrate as a mean target. Simple frames reach the
// encoder's best quality with far fewer bits, and then a higher target changes
// nothing. The finished page reports the measured average, so a low number does
// not look like a setting that was ignored.
const LOW_BITRATE_RATIO = 0.5;

function describeVideoBitrate(stats) {
  const bytes = Number(stats?.bytes), seconds = Number(stats?.seconds), target = Number(stats?.target);
  if (!(bytes > 0) || !(seconds > 0) || !(target > 0)) return null;
  const average = bytes * 8 / seconds;
  const text = "Average video bitrate: " + formatRate(average) + " (target " + formatRate(target) + ").";
  return average >= target * LOW_BITRATE_RATIO ? text :
    text + " Simple or still frames need less data than the target, so a higher Bitrate setting may not change the quality.";
}

async function firstSupported(Encoder, configs) {
  if (!Encoder?.isConfigSupported) return null;
  for (const config of configs) {
    try {
      if ((await Encoder.isConfigSupported(config)).supported) return config;
    } catch (error) {
      if (isMemoryError(error)) throw error;
      // A rejected profile is a capability miss; try the next explicit config.
    }
  }
  return null;
}

async function chooseCodecs(scope, params, profiles, haveAudio) {
  const common = {
    width: evenDimension(params.width), height: evenDimension(params.height),
    bitrate: videoBitrate(params, profiles), framerate: params.rate,
    latencyMode: "quality", avc: { format: "avc" },
  };
  // Probe high before main and baseline. Level 5.2 covers 4K60; level 6.2
  // permits larger output rates on encoders that implement it.
  const video = await firstSupported(scope.VideoEncoder,
    ["640034", "64003e", "640033", "64002a", "4d0034", "4d002a", "420034", "42002a"].map(
      (profile) => ({ ...common, codec: "avc1." + profile }),
    ));
  if (!video) throw new Error(
    "MP4 is unavailable in this browser because it cannot encode H.264 at this size and frame rate. Try a smaller size, Google Chrome, the desktop app, or MKV/WebM.",
  );
  let audio = null;
  if (haveAudio) {
    const configs = ["mp4a.40.2", "opus"].map(
      (codec) => ({ codec, sampleRate: SAMPLE_RATE, numberOfChannels: 2, bitrate: 128000 }),
    );
    // AAC priming is measured by decoding one packet; without an AAC decoder
    // the encoder alone cannot produce timed audio.
    let decodesAac = false;
    try {
      decodesAac = typeof scope.AudioDecoder?.isConfigSupported === "function" &&
        Boolean((await scope.AudioDecoder.isConfigSupported(
          { codec: configs[0].codec, sampleRate: SAMPLE_RATE, numberOfChannels: 2 },
        )).supported);
    } catch (error) {
      if (isMemoryError(error)) throw error;
    }
    if (!decodesAac) configs.shift();
    audio = await firstSupported(scope.AudioEncoder, configs);
    if (!audio) throw new Error(
      "MP4 audio is unavailable in this browser because it cannot encode AAC or Opus. Try Google Chrome, the desktop app, or MKV/WebM.",
    );
  }
  return { video, audio };
}

module.exports = {
  describeVideoBitrate,
  MP4_FORMAT, SAMPLE_RATE, chooseCodecs, evenDimension, firstSupported,
  frameCount, frameTiming, isMemoryError, isMp4, projectFrame, videoBitrate,
};
