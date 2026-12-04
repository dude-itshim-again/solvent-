use calamine::{open_workbook_auto, Data, Reader};
use rust_xlsxwriter::{Format, Workbook};
use serde_json::{Map, Value};
use std::collections::HashSet;
use std::fs::File;
use std::io::BufWriter;
use std::path::Path;

pub fn is_tabular_read_ext(ext: &str) -> bool {
    matches!(ext, "csv" | "json" | "xlsx" | "xls" | "xlsm" | "ods")
}

pub fn is_tabular_write_ext(ext: &str) -> bool {
    matches!(ext, "csv" | "json" | "xlsx")
}

#[derive(Clone, Debug)]
enum CellValue {
    Empty,
    Bool(bool),
    Int(i64),
    Float(f64),
    Text(String),
}

impl CellValue {
    fn from_str_inferred(raw: &str) -> Self {
        let s = raw.trim();
        if s.is_empty() {
            return CellValue::Empty;
        }
        if s.eq_ignore_ascii_case("true") {
            return CellValue::Bool(true);
        }
        if s.eq_ignore_ascii_case("false") {
            return CellValue::Bool(false);
        }
        if let Ok(i) = s.parse::<i64>() {
            return CellValue::Int(i);
        }
        if let Ok(f) = s.parse::<f64>() {
            if f.is_finite() {
                return CellValue::Float(f);
            }
        }
        CellValue::Text(raw.to_string())
    }

    fn from_json(v: &Value) -> Self {
        match v {
            Value::Null => CellValue::Empty,
            Value::Bool(b) => CellValue::Bool(*b),
            Value::Number(n) => {
                if let Some(i) = n.as_i64() {
                    CellValue::Int(i)
                } else if let Some(f) = n.as_f64() {
                    CellValue::Float(f)
                } else {
                    CellValue::Text(n.to_string())
                }
            }
            Value::String(s) => CellValue::Text(s.clone()),
            other => CellValue::Text(other.to_string()),
        }
    }

    fn from_calamine(d: &Data) -> Self {
        match d {
            Data::Empty => CellValue::Empty,
            Data::Bool(b) => CellValue::Bool(*b),
            Data::Int(i) => CellValue::Int(*i),
            Data::Float(f) => CellValue::Float(*f),
            Data::String(s) => CellValue::Text(s.clone()),
            Data::DateTime(dt) => CellValue::Text(dt.to_string()),
            Data::DateTimeIso(s) => CellValue::Text(s.clone()),
            Data::DurationIso(s) => CellValue::Text(s.clone()),
            Data::Error(e) => CellValue::Text(format!("{e:?}")),
        }
    }

    fn to_csv_string(&self) -> String {
        match self {
            CellValue::Empty => String::new(),
            CellValue::Bool(b) => b.to_string(),
            CellValue::Int(i) => i.to_string(),
            CellValue::Float(f) => f.to_string(),
            CellValue::Text(s) => s.clone(),
        }
    }

    fn to_json_value(&self) -> Value {
        match self {
            CellValue::Empty => Value::Null,
            CellValue::Bool(b) => Value::Bool(*b),
            CellValue::Int(i) => Value::Number((*i).into()),
            CellValue::Float(f) => serde_json::Number::from_f64(*f)
                .map(Value::Number)
                .unwrap_or(Value::Null),
            CellValue::Text(s) => Value::String(s.clone()),
        }
    }
}

struct TableData {
    headers: Vec<String>,
    rows: Vec<Vec<CellValue>>,
}

fn read_csv(path: &Path) -> Result<TableData, String> {
    let mut reader = csv::ReaderBuilder::new()
        .flexible(true)
        .from_path(path)
        .map_err(|e| format!("Failed to open CSV '{}': {e}", path.display()))?;

    let headers: Vec<String> = reader
        .headers()
        .map_err(|e| format!("Failed to read CSV headers: {e}"))?
        .iter()
        .map(|h| h.to_string())
        .collect();

    let mut rows = Vec::new();
    for record in reader.records() {
        let rec = record.map_err(|e| format!("Failed to parse CSV row: {e}"))?;
        let row = rec.iter().map(CellValue::from_str_inferred).collect();
        rows.push(row);
    }

    Ok(TableData { headers, rows })
}

fn read_json(path: &Path) -> Result<TableData, String> {
    let file = File::open(path)
        .map_err(|e| format!("Failed to open JSON '{}': {e}", path.display()))?;
    let value: Value =
        serde_json::from_reader(file).map_err(|e| format!("Invalid JSON input: {e}"))?;

    match value {
        Value::Array(items) => {
            if items.is_empty() {
                return Ok(TableData {
                    headers: vec![],
                    rows: vec![],
                });
            }

            if items.iter().all(|v| v.is_object()) {
                let mut headers = Vec::new();
                let mut seen = HashSet::new();
                for item in &items {
                    if let Some(obj) = item.as_object() {
                        for key in obj.keys() {
                            if seen.insert(key.clone()) {
                                headers.push(key.clone());
                            }
                        }
                    }
                }

                let mut rows = Vec::with_capacity(items.len());
                for item in &items {
                    let obj = item.as_object().expect("checked object");
                    let row = headers
                        .iter()
                        .map(|h| obj.get(h).map(CellValue::from_json).unwrap_or(CellValue::Empty))
                        .collect();
                    rows.push(row);
                }
                return Ok(TableData { headers, rows });
            }

            if items.iter().all(|v| v.is_array()) {
                let mut iter = items.into_iter();
                let first = iter.next().unwrap_or(Value::Array(vec![]));
                let headers: Vec<String> = first
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|v| CellValue::from_json(v).to_csv_string())
                    .collect();
                let rows = iter
                    .map(|r| {
                        r.as_array()
                            .unwrap()
                            .iter()
                            .map(CellValue::from_json)
                            .collect()
                    })
                    .collect();
                return Ok(TableData { headers, rows });
            }

            let headers = vec!["value".to_string()];
            let rows = items
                .iter()
                .map(|item| vec![CellValue::from_json(item)])
                .collect();
            Ok(TableData { headers, rows })
        }
        Value::Object(obj) => {
            let headers = vec!["key".to_string(), "value".to_string()];
            let rows = obj
                .iter()
                .map(|(k, v)| vec![CellValue::Text(k.clone()), CellValue::from_json(v)])
                .collect();
            Ok(TableData { headers, rows })
        }
        other => Ok(TableData {
            headers: vec!["value".to_string()],
            rows: vec![vec![CellValue::from_json(&other)]],
        }),
    }
}

fn read_spreadsheet(path: &Path) -> Result<TableData, String> {
    let mut workbook = open_workbook_auto(path)
        .map_err(|e| format!("Failed to open spreadsheet '{}': {e}", path.display()))?;

    let sheet_names = workbook.sheet_names().to_owned();
    let first_sheet = sheet_names
        .first()
        .ok_or_else(|| "Workbook contains no worksheets".to_string())?;

    let range = workbook
        .worksheet_range(first_sheet)
        .map_err(|e| format!("Failed to read sheet '{first_sheet}': {e}"))?;

    let mut rows_iter = range.rows();
    let header_row = match rows_iter.next() {
        Some(r) => r,
        None => {
            return Ok(TableData {
                headers: vec![],
                rows: vec![],
            })
        }
    };

    let headers: Vec<String> = header_row
        .iter()
        .enumerate()
        .map(|(idx, cell)| {
            let text = CellValue::from_calamine(cell).to_csv_string();
            if text.trim().is_empty() {
                format!("column_{}", idx + 1)
            } else {
                text
            }
        })
        .collect();

    let rows: Vec<Vec<CellValue>> = rows_iter
        .map(|r| r.iter().map(CellValue::from_calamine).collect())
        .collect();

    Ok(TableData { headers, rows })
}

fn write_csv(table: &TableData, output_path: &Path) -> Result<(), String> {
    let mut writer = csv::Writer::from_path(output_path)
        .map_err(|e| format!("Failed to create CSV '{}': {e}", output_path.display()))?;

    if !table.headers.is_empty() {
        writer
            .write_record(&table.headers)
            .map_err(|e| format!("Failed to write CSV header: {e}"))?;
    }

    for row in &table.rows {
        let record: Vec<String> = row.iter().map(CellValue::to_csv_string).collect();
        writer
            .write_record(&record)
            .map_err(|e| format!("Failed to write CSV row: {e}"))?;
    }

    writer
        .flush()
        .map_err(|e| format!("Failed to flush CSV output: {e}"))
}

fn write_json(table: &TableData, output_path: &Path) -> Result<(), String> {
    let mut objects = Vec::with_capacity(table.rows.len());

    for row in &table.rows {
        let mut map = Map::new();
        for (idx, header) in table.headers.iter().enumerate() {
            let val = row
                .get(idx)
                .map(CellValue::to_json_value)
                .unwrap_or(Value::Null);
            map.insert(header.clone(), val);
        }
        objects.push(Value::Object(map));
    }

    let file = File::create(output_path)
        .map_err(|e| format!("Failed to create JSON '{}': {e}", output_path.display()))?;
    let writer = BufWriter::new(file);
    serde_json::to_writer_pretty(writer, &objects)
        .map_err(|e| format!("Failed to write JSON output: {e}"))
}

fn write_xlsx(table: &TableData, output_path: &Path) -> Result<(), String> {
    let mut workbook = Workbook::new();
    let worksheet = workbook.add_worksheet();
    let bold_header = Format::new().set_bold();

    for (col, header) in table.headers.iter().enumerate() {
        worksheet
            .write_string_with_format(0, col as u16, header, &bold_header)
            .map_err(|e| format!("Failed to write XLSX header: {e}"))?;
    }

    let start_row: u32 = if table.headers.is_empty() { 0 } else { 1 };

    for (r_idx, row) in table.rows.iter().enumerate() {
        let row_num = start_row + r_idx as u32;
        for (c_idx, cell) in row.iter().enumerate() {
            let col_num = c_idx as u16;
            match cell {
                CellValue::Empty => {}
                CellValue::Bool(b) => {
                    worksheet
                        .write_boolean(row_num, col_num, *b)
                        .map_err(|e| format!("XLSX write error: {e}"))?;
                }
                CellValue::Int(i) => {
                    worksheet
                        .write_number(row_num, col_num, *i as f64)
                        .map_err(|e| format!("XLSX write error: {e}"))?;
                }
                CellValue::Float(f) => {
                    worksheet
                        .write_number(row_num, col_num, *f)
                        .map_err(|e| format!("XLSX write error: {e}"))?;
                }
                CellValue::Text(s) => {
                    worksheet
                        .write_string(row_num, col_num, s)
                        .map_err(|e| format!("XLSX write error: {e}"))?;
                }
            }
        }
    }

    worksheet.autofit();

    workbook
        .save(output_path)
        .map_err(|e| format!("Failed to save XLSX '{}': {e}", output_path.display()))
}

pub fn convert_data(
    input_path: &Path,
    source_ext: &str,
    target_ext: &str,
    output_path: &Path,
) -> Result<(), String> {
    let table = match source_ext {
        "csv" => read_csv(input_path)?,
        "json" => read_json(input_path)?,
        "xlsx" | "xls" | "xlsm" | "ods" => read_spreadsheet(input_path)?,
        other => return Err(format!("Unsupported tabular source format: {other}")),
    };

    match target_ext {
        "csv" => write_csv(&table, output_path),
        "json" => write_json(&table, output_path),
        "xlsx" => write_xlsx(&table, output_path),
        other => Err(format!("Unsupported tabular target format: {other}")),
    }
}

