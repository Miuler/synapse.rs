/** Por qué no se pudo mostrar un modelo: cada motivo tiene su texto en la interfaz. */
export type ModelErrorCode = 'corrupt' | 'empty' | 'compression' | 'missing' | 'webgl';

export class ModelError extends Error {
  constructor(
    readonly code: ModelErrorCode,
    message: string = code,
  ) {
    super(message);
    this.name = 'ModelError';
  }
}

const GLB_MAGIC = 0x46546c67; // "glTF"

/** Comprueba la cabecera del `.glb`: así un archivo cortado a medias da un error claro y no uno del lector. */
export function assertGlb(data: ArrayBuffer): void {
  if (data.byteLength < 12) throw new ModelError('corrupt', `${data.byteLength} bytes`);
  const view = new DataView(data);
  if (view.getUint32(0, true) !== GLB_MAGIC) throw new ModelError('corrupt', 'not a glTF binary');
  const version = view.getUint32(4, true);
  if (version !== 2) throw new ModelError('corrupt', `glTF ${version}`);
  const declared = view.getUint32(8, true);
  if (declared > data.byteLength) throw new ModelError('corrupt', `${data.byteLength} / ${declared} bytes`);
}

/** Traduce un fallo del lector: la compresión que no se sabe leer no es un archivo dañado. */
export function toModelError(error: unknown): ModelError {
  if (error instanceof ModelError) return error;
  const message = error instanceof Error ? error.message : String(error);
  return new ModelError(/DRACOLoader|KTX2Loader/.test(message) ? 'compression' : 'corrupt', message);
}
