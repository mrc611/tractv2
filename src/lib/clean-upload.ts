// Rebuild media before either encryption or public upload. Never fall back to
// sending an original file if the container is malformed or unsupported.
export async function cleanMedia(source: Blob): Promise<Blob> {
  if (source.size > 256 * 1024 * 1024)
    throw new Error("Для очистки выберите медиа до 256 МБ");
  const {
    Input,
    BlobSource,
    ALL_FORMATS,
    Output,
    Mp4OutputFormat,
    WebMOutputFormat,
    BufferTarget,
    Conversion,
  } = await import("mediabunny");
  const input = new Input({
    source: new BlobSource(source),
    formats: ALL_FORMATS,
  });
  try {
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    if (!video && !audio) throw new Error("Не удалось распознать медиа");
    // Conversion copies track names and language independently of file tags.
    for (const track of [video, audio])
      if (track) {
        track.getName = async () => null;
        track.getLanguageCode = async () => "und";
      }
    const webm = /webm|ogg/i.test(source.type);
    const output = new Output({
      format: webm ? new WebMOutputFormat() : new Mp4OutputFormat(),
      target: new BufferTarget(),
    });
    const conversion = await Conversion.init({
      input,
      output,
      tracks: "primary",
      tags: { creationTime: null },
      showWarnings: false,
    });
    if (
      !conversion.isValid ||
      conversion.discardedTracks.some(
        (t) => t.track === video || t.track === audio,
      )
    )
      throw new Error("Нельзя очистить файл без потери звука или видео");
    await conversion.execute();
    const data = output.target.buffer;
    if (!data) throw new Error("Не удалось очистить файл");
    return new Blob([data], {
      type: (video ? "video/" : "audio/") + (webm ? "webm" : "mp4"),
    });
  } finally {
    input.dispose();
  }
}
export async function cleanDocument(source: File) {
  if (!/\.(txt|csv|md)$/i.test(source.name) || source.size > 24 * 1024 * 1024)
    throw new Error(
      "Не удаётся гарантировать удаление метаданных. Поддерживаются фото, видео, аудио и документы TXT, CSV, MD.",
    );
  const text = new TextDecoder("utf-8", { fatal: true }).decode(
    await source.arrayBuffer(),
  );
  if (text.includes("\0")) throw new Error("Файл не является текстовым");
  return new Blob([text], { type: "text/plain" });
}
