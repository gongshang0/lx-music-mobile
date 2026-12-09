package com.gongshang.lxmusic.mobile.lyric;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.view.View;

/**
 * 桌面歌词悬浮窗上的控制键（上一首 / 播放暂停 / 下一首）。
 * 直接用 Canvas 画图标，不依赖字体里的媒体符号，避免不同机型显示成彩色 emoji 或方块。
 */
public class LyricControlButton extends View {
  public static final int TYPE_PREV = 0;
  public static final int TYPE_PLAY = 1;
  public static final int TYPE_PAUSE = 2;
  public static final int TYPE_NEXT = 3;

  private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
  private final Path path = new Path();
  private int type = TYPE_PLAY;

  public LyricControlButton(Context context) {
    super(context);
    paint.setStyle(Paint.Style.FILL);
    paint.setColor(Color.WHITE);
    paint.setShadowLayer(2f * context.getResources().getDisplayMetrics().density, 0f, 1f, 0x99000000);
    // 阴影需要软件层绘制
    setLayerType(LAYER_TYPE_SOFTWARE, null);
  }

  public void setType(int type) {
    if (this.type == type) return;
    this.type = type;
    invalidate();
  }

  public void setColor(int color) {
    if (paint.getColor() == color) return;
    paint.setColor(color);
    invalidate();
  }

  public void setShadowColor(int color) {
    paint.setShadowLayer(2f * getResources().getDisplayMetrics().density, 0f, 1f, color);
    invalidate();
  }

  @Override
  protected void onDraw(Canvas canvas) {
    super.onDraw(canvas);
    float w = getWidth();
    float h = getHeight();
    if (w <= 0 || h <= 0) return;
    float cx = w / 2f;
    float cy = h / 2f;
    float s = Math.min(w, h) * 0.28f;

    path.reset();
    switch (type) {
      case TYPE_PREV:
        // 竖条 + 向左三角
        path.addRect(cx - s * 1.55f, cy - s, cx - s * 1.15f, cy + s, Path.Direction.CW);
        path.moveTo(cx - s * 0.85f, cy);
        path.lineTo(cx + s * 0.9f, cy - s);
        path.lineTo(cx + s * 0.9f, cy + s);
        path.close();
        break;
      case TYPE_NEXT:
        // 向右三角 + 竖条
        path.moveTo(cx + s * 0.85f, cy);
        path.lineTo(cx - s * 0.9f, cy - s);
        path.lineTo(cx - s * 0.9f, cy + s);
        path.close();
        path.addRect(cx + s * 1.15f, cy - s, cx + s * 1.55f, cy + s, Path.Direction.CW);
        break;
      case TYPE_PAUSE:
        path.addRect(cx - s * 0.75f, cy - s, cx - s * 0.2f, cy + s, Path.Direction.CW);
        path.addRect(cx + s * 0.2f, cy - s, cx + s * 0.75f, cy + s, Path.Direction.CW);
        break;
      case TYPE_PLAY:
      default:
        path.moveTo(cx - s * 0.65f, cy - s);
        path.lineTo(cx + s * 0.85f, cy);
        path.lineTo(cx - s * 0.65f, cy + s);
        path.close();
        break;
    }
    canvas.drawPath(path, paint);
  }
}
