/** 幕面归一化坐标点（幕面矩形为 [0,1]×[0,1]，y 向下） */
export interface Pt {
  x: number;
  y: number;
}

/** 投影机四角，顺序固定为：左上、右上、右下、左下（对应输出图四角） */
export type Quad = [Pt, Pt, Pt, Pt];

export interface BaseImage {
  data: Uint8ClampedArray; // RGBA，长度 = width*height*4
  width: number;
  height: number;
}
