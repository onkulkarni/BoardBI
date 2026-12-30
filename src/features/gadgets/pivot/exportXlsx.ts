import type { PivotGridModel } from "../../../lib/pivotLayout";

// exceljs is large, so it is only loaded when someone actually exports.
export async function pivotToXlsx(grid: PivotGridModel, summaryBelow: boolean): Promise<Blob> {
  const { default: ExcelJS } = await import("exceljs");
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Pivot", {
    views: [{ state: "frozen", xSplit: grid.labelColumns, ySplit: grid.header.length }],
  });
  sheet.properties.outlineProperties = { summaryBelow, summaryRight: true };

  const border = { bottom: { style: "thin" as const, color: { argb: "FF8EA9DB" } } };
  grid.header.forEach((cells, r) => {
    for (const cell of cells) {
      const row = r + 1;
      const col = cell.col! + 1;
      const target = sheet.getCell(row, col);
      target.value = cell.text;
      target.font = { bold: true };
      target.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9E1F2" } };
      target.border = border;
      target.alignment = { vertical: "top", horizontal: col > grid.labelColumns ? "center" : "left" };
      const rowSpan = cell.rowSpan ?? 1;
      const colSpan = cell.colSpan ?? 1;
      if (rowSpan > 1 || colSpan > 1) {
        sheet.mergeCells(row, col, row + rowSpan - 1, col + colSpan - 1);
      }
    }
  });

  grid.body.forEach((line, r) => {
    const row = sheet.getRow(grid.header.length + r + 1);
    line.labels.forEach((cell, c) => {
      const target = row.getCell(c + 1);
      // Strings are stored as text, so a value starting with "=" is never a formula.
      target.value = cell.text;
      if (cell.indent) target.alignment = { indent: cell.indent };
    });
    line.values.forEach((cell, c) => {
      const target = row.getCell(grid.labelColumns + c + 1);
      target.value = cell.num ?? null;
      if (cell.numFmt) target.numFmt = cell.numFmt;
    });
    if (line.kind !== "item") {
      row.font = { bold: true };
      row.eachCell({ includeEmpty: true }, (c) => (c.border = border));
    }
    if (line.kind !== "grand") row.outlineLevel = Math.min(line.level, 7);
  });

  for (let c = 1; c <= grid.labelColumns + grid.valueColumns; c++) {
    sheet.getColumn(c).width = c <= grid.labelColumns ? 28 : 16;
  }

  const buffer = await book.xlsx.writeBuffer();
  return new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}
