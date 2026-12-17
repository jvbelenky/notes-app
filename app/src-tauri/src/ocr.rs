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
        Graphics::Imaging::{
            BitmapAlphaMode, BitmapDecoder, BitmapInterpolationMode, BitmapPixelFormat,
            BitmapTransform, ColorManagementMode, ExifOrientationMode,
        },
        Media::Ocr::OcrEngine,
        Storage::Streams::{DataWriter, InMemoryRandomAccessStream},
    };

    /// The error's own words, or `what` when it has none (a null engine, an empty error).
    fn said(e: windows::core::Error, what: &str) -> String {
        let m = e.message();
        if m.trim().is_empty() {
            format!("{what} ({})", e.code())
        } else {
            m
        }
    }

    let stream = InMemoryRandomAccessStream::new().map_err(|e| said(e, "no stream"))?;
    let decode = || -> windows::core::Result<_> {
        let writer = DataWriter::CreateDataWriter(&stream)?;
        writer.WriteBytes(bytes)?;
        writer.StoreAsync()?.join()?;
        writer.DetachStream()?;
        stream.Seek(0)?;
        let decoder = BitmapDecoder::CreateAsync(&stream)?.join()?;
        // upright as the photo's EXIF says, and no larger than the engine reads
        let transform = BitmapTransform::new()?;
        let (w, h) = (decoder.PixelWidth()?, decoder.PixelHeight()?);
        let max = OcrEngine::MaxImageDimension()?;
        let long = w.max(h);
        if long > max {
            let scale = f64::from(max) / f64::from(long);
            transform.SetScaledWidth(((f64::from(w) * scale) as u32).clamp(1, max))?;
            transform.SetScaledHeight(((f64::from(h) * scale) as u32).clamp(1, max))?;
            transform.SetInterpolationMode(BitmapInterpolationMode::Fant)?;
        }
        decoder
            .GetSoftwareBitmapTransformedAsync(
                BitmapPixelFormat::Bgra8,
                BitmapAlphaMode::Premultiplied,
                &transform,
                ExifOrientationMode::RespectExifOrientation,
                ColorManagementMode::DoNotColorManage,
            )?
            .join()
    };
    let bitmap = decode().map_err(|e| said(e, "could not decode the image"))?;
    let engine = OcrEngine::TryCreateFromUserProfileLanguages()
        .map_err(|e| said(e, "no OCR language installed"))?;
    let read = || -> windows::core::Result<String> {
        let result = engine.RecognizeAsync(&bitmap)?.join()?;
        let mut lines = Vec::new();
        for line in result.Lines()? {
            lines.push(line.Text()?.to_string());
        }
        Ok(lines.join("\n"))
    };
    read().map_err(|e| said(e, "could not read the image"))
}

#[cfg(not(windows))]
fn recognize(_bytes: &[u8]) -> Result<String, String> {
    Err("unsupported".into())
}
