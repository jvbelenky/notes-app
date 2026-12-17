//! Text out of an image, by Windows' own OCR in the languages of the user's profile.

use tauri::ipc::{InvokeBody, Request};

/// The image file's bytes come as the raw request body; the text comes back a line per line.
#[tauri::command]
pub async fn ocr(request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected the image's bytes".into());
    };
    let bytes = bytes.clone();
    // the WinRT calls block until done
    tauri::async_runtime::spawn_blocking(move || recognize(&bytes))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(windows)]
fn recognize(bytes: &[u8]) -> Result<String, String> {
    use windows::{
        Graphics::Imaging::{BitmapDecoder, BitmapPixelFormat, SoftwareBitmap},
        Media::Ocr::OcrEngine,
        Storage::Streams::{DataWriter, InMemoryRandomAccessStream},
    };

    let run = || -> windows::core::Result<String> {
        let stream = InMemoryRandomAccessStream::new()?;
        let writer = DataWriter::CreateDataWriter(&stream)?;
        writer.WriteBytes(bytes)?;
        writer.StoreAsync()?.join()?;
        writer.DetachStream()?;
        stream.Seek(0)?;
        let decoder = BitmapDecoder::CreateAsync(&stream)?.join()?;
        let bitmap = decoder.GetSoftwareBitmapAsync()?.join()?;
        let bitmap = SoftwareBitmap::Convert(&bitmap, BitmapPixelFormat::Bgra8)?;
        let engine = OcrEngine::TryCreateFromUserProfileLanguages()?;
        let result = engine.RecognizeAsync(&bitmap)?.join()?;
        let mut lines = Vec::new();
        for line in result.Lines()? {
            lines.push(line.Text()?.to_string());
        }
        Ok(lines.join("\n"))
    };
    run().map_err(|e| e.message())
}

#[cfg(not(windows))]
fn recognize(_bytes: &[u8]) -> Result<String, String> {
    Err("unsupported".into())
}
