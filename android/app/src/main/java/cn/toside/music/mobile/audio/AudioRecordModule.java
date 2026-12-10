package com.gongshang.lxmusic.mobile.audio;

import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/**
 * 听歌识曲用的麦克风采样模块。
 * 只录一小段 16kHz 单声道 PCM，写成 WAV 到 app cache 目录，返回 file:// URI 给 JS 上传。
 * 不依赖任何第三方 npm 包，避免再给 CI 增加未声明依赖的风险。
 */
public class AudioRecordModule extends ReactContextBaseJavaModule {
  private static final int SAMPLE_RATE = 16000;
  private static final int CHANNEL_CONFIG = AudioFormat.CHANNEL_IN_MONO;
  private static final int AUDIO_FORMAT = AudioFormat.ENCODING_PCM_16BIT;
  private static final String SAMPLE_FILE = "lx_recognize_sample.wav";

  private volatile AudioRecord activeRecorder;

  public AudioRecordModule(ReactApplicationContext reactContext) {
    super(reactContext);
  }

  @Override
  public String getName() {
    return "AudioRecordModule";
  }

  /**
   * 录音并返回 WAV 文件 URI。durationMs 建议 10000~15000。
   */
  @ReactMethod
  public void record(final int durationMs, final Promise promise) {
    if (durationMs < 1000 || durationMs > 60000) {
      promise.reject("INVALID_DURATION", "duration must be between 1000 and 60000 ms");
      return;
    }

    final AudioRecord recorder;
    try {
      int minBufferSize = AudioRecord.getMinBufferSize(SAMPLE_RATE, CHANNEL_CONFIG, AUDIO_FORMAT);
      if (minBufferSize <= 0) {
        promise.reject("AUDIO_UNAVAILABLE", "getMinBufferSize failed");
        return;
      }
      recorder = new AudioRecord(MediaRecorder.AudioSource.MIC, SAMPLE_RATE, CHANNEL_CONFIG,
        AUDIO_FORMAT, minBufferSize * 2);
    } catch (Exception e) {
      promise.reject("AUDIO_UNAVAILABLE", String.valueOf(e.getMessage()));
      return;
    }

    if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
      recorder.release();
      promise.reject("AUDIO_UNAVAILABLE", "microphone unavailable or permission denied");
      return;
    }
    activeRecorder = recorder;

    // 在独立线程录音，避免阻塞 RN native modules 线程
    new Thread(new Runnable() {
      @Override
      public void run() {
        ByteArrayOutputStream pcm = new ByteArrayOutputStream();
        byte[] buffer = new byte[640]; // 20ms @ 16kHz 16bit mono
        try {
          recorder.startRecording();
          long start = System.currentTimeMillis();
          while (System.currentTimeMillis() - start < durationMs) {
            int size = recorder.read(buffer, 0, buffer.length);
            if (size > 0) {
              pcm.write(buffer, 0, size);
            } else if (size < 0) {
              break;
            }
          }
        } catch (Exception e) {
          // 录音失败按空数据处理，下面统一 reject
        } finally {
          try {
            recorder.stop();
          } catch (Exception ignored) {
            // startRecording 失败时 stop() 可能抛异常，忽略
          }
          recorder.release();
          if (activeRecorder == recorder) activeRecorder = null;
        }

        byte[] data = pcm.toByteArray();
        // 至少 100ms 音频，太短没有识别价值
        if (data.length < 3200) {
          promise.reject("AUDIO_EMPTY", "no audio captured");
          return;
        }

        File file = new File(getReactApplicationContext().getCacheDir(), SAMPLE_FILE);
        FileOutputStream out = null;
        try {
          out = new FileOutputStream(file);
          out.write(buildWavHeader(data.length));
          out.write(data);
          out.flush();
          promise.resolve("file://" + file.getAbsolutePath());
        } catch (IOException e) {
          promise.reject("WRITE_FAILED", String.valueOf(e.getMessage()));
        } finally {
          if (out != null) {
            try {
              out.close();
            } catch (IOException ignored) {
              // 忽略
            }
          }
        }
      }
    }, "lx-audio-record").start();
  }

  @ReactMethod
  public void cancel(Promise promise) {
    AudioRecord recorder = activeRecorder;
    if (recorder != null) {
      activeRecorder = null;
      try {
        recorder.stop();
      } catch (Exception ignored) {
        // 忽略
      }
      recorder.release();
    }
    promise.resolve(null);
  }

  private static byte[] buildWavHeader(int dataLength) {
    byte[] header = new byte[44];
    putAscii(header, 0, "RIFF");
    putInt(header, 4, 36 + dataLength);
    putAscii(header, 8, "WAVE");
    putAscii(header, 12, "fmt ");
    putInt(header, 16, 16);          // PCM chunk size
    putShort(header, 20, (short) 1); // PCM format
    putShort(header, 22, (short) 1); // mono
    putInt(header, 24, SAMPLE_RATE);
    putInt(header, 28, SAMPLE_RATE * 2); // byte rate
    putShort(header, 32, (short) 2);     // block align
    putShort(header, 34, (short) 16);    // bits per sample
    putAscii(header, 36, "data");
    putInt(header, 40, dataLength);
    return header;
  }

  private static void putAscii(byte[] target, int offset, String value) {
    for (int i = 0; i < value.length(); i++) target[offset + i] = (byte) value.charAt(i);
  }

  private static void putInt(byte[] target, int offset, int value) {
    target[offset] = (byte) value;
    target[offset + 1] = (byte) (value >> 8);
    target[offset + 2] = (byte) (value >> 16);
    target[offset + 3] = (byte) (value >> 24);
  }

  private static void putShort(byte[] target, int offset, short value) {
    target[offset] = (byte) value;
    target[offset + 1] = (byte) (value >> 8);
  }
}
