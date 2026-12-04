use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, ImageFormat, Rgb, RgbImage};
use lopdf::content::{Content, Operation};
use lopdf::{dictionary, Document, Object, Stream};
use std::fs::File;
use std::io::BufWriter;
use std::path::{Path, PathBuf};

pub fn is_image_ext(ext: &str) -> bool {
    matches!(
        ext,
        "png" | "jpg" | "jpeg" | "webp" | "bmp" | "ico" | "tiff" | "tif" | "gif"
    )
}

/// Composites an image onto an opaque white canvas so formats without alpha
/// (JPEG, PDF) render transparent regions cleanly instead of black.
fn flatten_to_rgb(img: &DynamicImage) -> RgbImage {
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    let mut rgb = RgbImage::new(w, h);

    for (x, y, px) in rgba.enumerate_pixels() {
        let a = px[3] as f32 / 255.0;
        let inv = 1.0 - a;
        let r = (px[0] as f32 * a + 255.0 * inv).round() as u8;
        let g = (px[1] as f32 * a + 255.0 * inv).round() as u8;
        let b = (px[2] as f32 * a + 255.0 * inv).round() as u8;
        rgb.put_pixel(x, y, Rgb([r, g, b]));
    }

    rgb
}

/// Converts a single image between PNG, JPG, WebP, BMP, ICO, and TIFF.
pub fn convert_image(
    input_path: &Path,
    target_format: &str,
    output_path: &Path,
) -> Result<(), String> {
    let decoded = image::open(input_path)
        .map_err(|e| format!("Failed to decode image '{}': {e}", input_path.display()))?;

    match target_format {
        "png" => decoded
            .save_with_format(output_path, ImageFormat::Png)
            .map_err(|e| format!("Failed to write PNG: {e}")),
        "jpg" | "jpeg" => {
            let rgb = flatten_to_rgb(&decoded);
            let file = File::create(output_path)
                .map_err(|e| format!("Failed to create JPEG file: {e}"))?;
            let mut writer = BufWriter::new(file);
            let mut encoder = JpegEncoder::new_with_quality(&mut writer, 92);
            encoder
                .encode_image(&rgb)
                .map_err(|e| format!("Failed to encode JPEG: {e}"))
        }
        "webp" => decoded
            .save_with_format(output_path, ImageFormat::WebP)
            .map_err(|e| format!("Failed to write WebP: {e}")),
        "bmp" => decoded
            .save_with_format(output_path, ImageFormat::Bmp)
            .map_err(|e| format!("Failed to write BMP: {e}")),
        "ico" => {
            // ICO format requires dimensions <= 256x256.
            let resized = if decoded.width() > 256 || decoded.height() > 256 {
                decoded.resize(256, 256, FilterType::Lanczos3)
            } else {
                decoded
            };
            resized
                .save_with_format(output_path, ImageFormat::Ico)
                .map_err(|e| format!("Failed to write ICO: {e}"))
        }
        "tiff" | "tif" => decoded
            .save_with_format(output_path, ImageFormat::Tiff)
            .map_err(|e| format!("Failed to write TIFF: {e}")),
        other => Err(format!("Unsupported target image format: {other}")),
    }
}

/// Embeds one or more images into a multi-page PDF using pure-Rust `lopdf`.
/// Each image is placed on its own page sized proportionally at 96->72 pt/in.
pub fn images_to_pdf(input_paths: &[PathBuf], output_path: &Path) -> Result<(), String> {
    if input_paths.is_empty() {
        return Err("No images provided for PDF conversion".to_string());
    }

    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();
    let mut page_ids: Vec<Object> = Vec::with_capacity(input_paths.len());

    for img_path in input_paths {
        let decoded = image::open(img_path)
            .map_err(|e| format!("Failed to decode '{}': {e}", img_path.display()))?;
        let rgb = flatten_to_rgb(&decoded);
        let (width, height) = rgb.dimensions();

        let mut jpeg_bytes: Vec<u8> = Vec::new();
        {
            let mut encoder = JpegEncoder::new_with_quality(&mut jpeg_bytes, 95);
            encoder
                .encode_image(&rgb)
                .map_err(|e| format!("Failed to encode PDF image stream: {e}"))?;
        }

        let image_stream = Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => width as i32,
                "Height" => height as i32,
                "ColorSpace" => "DeviceRGB",
                "BitsPerComponent" => 8,
                "Filter" => "DCTDecode",
                "Length" => jpeg_bytes.len() as i32,
            },
            jpeg_bytes,
        );
        let image_id = doc.add_object(image_stream);

        // Convert pixels (assumed 96 DPI) to PDF points (72 DPI)
        let page_w = (width as f32 * 0.75).max(1.0);
        let page_h = (height as f32 * 0.75).max(1.0);

        let content = Content {
            operations: vec![
                Operation::new("q", vec![]),
                Operation::new(
                    "cm",
                    vec![
                        page_w.into(),
                        0.into(),
                        0.into(),
                        page_h.into(),
                        0.into(),
                        0.into(),
                    ],
                ),
                Operation::new("Do", vec![Object::Name(b"Im1".to_vec())]),
                Operation::new("Q", vec![]),
            ],
        };
        let encoded_content = content
            .encode()
            .map_err(|e| format!("Failed to encode PDF page content: {e}"))?;
        let content_id = doc.add_object(Stream::new(dictionary! {}, encoded_content));

        let resources = dictionary! {
            "XObject" => dictionary! {
                "Im1" => image_id,
            },
        };

        let page_id = doc.new_object_id();
        let page_dict = dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), page_w.into(), page_h.into()],
            "Resources" => resources,
            "Contents" => content_id,
        };
        doc.objects.insert(page_id, Object::Dictionary(page_dict));
        page_ids.push(page_id.into());
    }

    let pages_dict = dictionary! {
        "Type" => "Pages",
        "Kids" => page_ids,
        "Count" => input_paths.len() as i32,
    };
    doc.objects.insert(pages_id, Object::Dictionary(pages_dict));

    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => pages_id,
    });
    doc.trailer.set("Root", catalog_id);

    doc.compress();
    doc.save(output_path)
        .map_err(|e| format!("Failed to save PDF '{}': {e}", output_path.display()))?;

    Ok(())
}

