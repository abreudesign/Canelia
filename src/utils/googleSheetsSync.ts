import { CostDistributionConfig, ExpenseItem, Sale } from '../types';

export const GOOGLE_APPS_SCRIPT_CODE = `/**
 * =========================================================================
 * CONECTOR GOOGLE SHEETS - CANELIA REPOSTERÍA (VENTAS Y GASTOS DE INSUMOS)
 * =========================================================================
 * Instrucciones:
 * 1. Abre tu Google Sheet y ve a: Extensiones > Apps Script
 * 2. Borra el código existente, pega TODO este contenido y haz clic en Guardar (ícono de disquete).
 * 3. Haz clic en "Implementar" (arriba a la derecha) > "Nueva implementación".
 * 4. Tipo de implementación: Selecciona el engranaje > "Aplicación web".
 * 5. Configura:
 *    - Descripción: "Conector Canelia"
 *    - Ejecutar como: "Yo" (tu correo de Google)
 *    - Quién tiene acceso: "Cualquier usuario" (Anyone) -> ¡IMPORTANTE para conectar con la app!
 * 6. Haz clic en "Implementar", autoriza los permisos y COPIA la URL de la aplicación web.
 * 7. Pega esa URL en la ventana de sincronización de tu aplicación.
 */

function doGet(e) {
  return ContentService.createTextOutput(JSON.stringify({
    status: "ok",
    message: "Conexión exitosa con el Gestor Canelia",
    timestamp: new Date().toISOString()
  })).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    var contents = e.postData ? e.postData.contents : null;
    if (!contents) {
      return ContentService.createTextOutput(JSON.stringify({ status: "error", message: "No se recibieron datos" }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    var data = JSON.parse(contents);
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var action = data.action || 'sync_all';

    // 1. Prueba de conexión (Ping)
    if (action === 'ping') {
      return ContentService.createTextOutput(JSON.stringify({
        status: "ok",
        message: "Conexión verificada con éxito. Hoja de cálculo: " + ss.getName()
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // Pestaña 1: "Ventas"
    var sheetVentas = getOrCreateSheet(ss, "Ventas", getVentasHeaders(), "#D97706");
    
    // Pestaña 2: "Gastos de Insumos"
    var sheetGastos = getOrCreateSheet(ss, "Gastos de Insumos", getGastosHeaders(), "#0D9488");

    // 2. Sincronización completa de ambas hojas
    if (action === 'sync_all') {
      var salesCount = 0;
      var expensesCount = 0;

      if (Array.isArray(data.sales)) {
        writeAllSales(sheetVentas, data.sales);
        salesCount = data.sales.length;
      }

      if (Array.isArray(data.expenses)) {
        writeAllExpenses(sheetGastos, data.expenses);
        expensesCount = data.expenses.length;
      }

      return ContentService.createTextOutput(JSON.stringify({
        status: "ok",
        message: "Sincronización completa exitosa",
        salesSynced: salesCount,
        expensesSynced: expensesCount
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 3. Acciones puntuales de Ventas
    if (action === 'add_sale' || action === 'update_sale') {
      if (data.sale) {
        upsertSaleRow(sheetVentas, data.sale);
      }
      return ContentService.createTextOutput(JSON.stringify({ status: "ok", message: "Venta sincronizada" }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    if (action === 'delete_sale') {
      if (data.saleId) {
        deleteRowById(sheetVentas, data.saleId);
      }
      return ContentService.createTextOutput(JSON.stringify({ status: "ok", message: "Venta eliminada" }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // 4. Acciones puntuales de Gastos de Insumos
    if (action === 'add_expense' || action === 'update_expense') {
      if (data.expense) {
        upsertExpenseRow(sheetGastos, data.expense);
      }
      return ContentService.createTextOutput(JSON.stringify({ status: "ok", message: "Gasto sincronizado" }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    if (action === 'delete_expense') {
      if (data.expenseId) {
        deleteRowById(sheetGastos, data.expenseId);
      }
      return ContentService.createTextOutput(JSON.stringify({ status: "ok", message: "Gasto eliminado" }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    return ContentService.createTextOutput(JSON.stringify({ status: "ok", message: "Acción procesada" }))
      .setMimeType(ContentService.MimeType.JSON);

  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", message: err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

// -----------------------------------------------------------------------------
// FUNCIONES AUXILIARES DE GESTIÓN DE HOJAS Y FORMATOS
// -----------------------------------------------------------------------------

function getVentasHeaders() {
  return [
    "ID Venta",
    "Fecha",
    "Producto(s)",
    "Cant.",
    "Cliente",
    "Teléfono",
    "Descripción / Notas",
    "Delivery",
    "Precio Unit. (Bs)",
    "Total Venta (Bs)",
    "Tasa Cambio (Bs)",
    "Total Venta (USD)",
    "Reabastecimiento (Bs)",
    "Pago Mano de Obra (Bs)",
    "Luz & Gas (Bs)",
    "Ganancia Neta (Bs)",
    "Método de Pago",
    "Última Actualización"
  ];
}

function getGastosHeaders() {
  return [
    "ID Gasto",
    "Fecha",
    "Tipo",
    "Insumo / Concepto",
    "Categoría",
    "Cantidad",
    "Unidad / Empaque",
    "Contenido / Peso",
    "Costo (Bs)",
    "Tasa Dólar (Bs)",
    "Costo (USD)",
    "Proveedor",
    "Método de Pago",
    "Notas",
    "Última Actualización"
  ];
}

function getOrCreateSheet(ss, name, headers, headerColor) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }

  // Si está vacía o sin encabezados, inicializar
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    formatHeaderRow(sheet, headers.length, headerColor);
  } else {
    // Asegurar encabezados correctos en fila 1
    var currentHeaders = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
    var needsHeaders = false;
    for (var i = 0; i < headers.length; i++) {
      if (!currentHeaders[i]) {
        needsHeaders = true;
        break;
      }
    }
    if (needsHeaders) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      formatHeaderRow(sheet, headers.length, headerColor);
    }
  }

  return sheet;
}

function formatHeaderRow(sheet, numCols, color) {
  var range = sheet.getRange(1, 1, 1, numCols);
  range.setFontWeight("bold");
  range.setFontColor("#FFFFFF");
  range.setBackground(color);
  range.setHorizontalAlignment("center");
  sheet.setFrozenRows(1);
}

function saleToRow(s) {
  return [
    s.id || "",
    s.fecha || "",
    s.nombreProducto || "",
    s.cantidad || 1,
    s.cliente || "",
    s.telefonoCliente || "",
    s.descripcion || "",
    s.delivery ? "Sí" : "No",
    s.precioUnitario || 0,
    s.totalVenta || 0,
    s.tasaCambio || 0,
    s.totalVentaUSD || 0,
    s.reabastecimientoBs || 0,
    s.pagoMamaBs || 0,
    s.luzGasBs || 0,
    s.gananciaLimpiaBs || 0,
    s.metodoPago || "",
    new Date().toLocaleString("es-VE")
  ];
}

function expenseToRow(e) {
  return [
    e.id || "",
    e.fecha || "",
    e.tipo || "reabastecimiento",
    e.nombre || "",
    e.categoriaInsumo || "",
    e.cantidad || 1,
    e.unidad || "",
    e.pesoOContenido || "",
    e.costoBs || 0,
    e.tasaDolar || 0,
    e.costoUSD || 0,
    e.proveedor || "",
    e.metodoPago || "",
    e.notas || "",
    new Date().toLocaleString("es-VE")
  ];
}

function writeAllSales(sheet, sales) {
  var lastRow = sheet.getLastRow();
  var headers = getVentasHeaders();
  
  // Limpiar contenido previo de datos (dejar fila 1 intacta)
  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, headers.length).clearContent();
  }

  if (sales.length === 0) return;

  var rows = sales.map(saleToRow);
  sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);

  // Formato de columnas numéricas
  try {
    // Columnas de moneda en Bs (9, 10, 13, 14, 15, 16)
    sheet.getRange(2, 9, rows.length, 2).setNumberFormat("#,##0.00");
    sheet.getRange(2, 12, rows.length, 1).setNumberFormat("$#,##0.00");
    sheet.getRange(2, 13, rows.length, 4).setNumberFormat("#,##0.00");
  } catch(e) {}
}

function writeAllExpenses(sheet, expenses) {
  var lastRow = sheet.getLastRow();
  var headers = getGastosHeaders();

  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, headers.length).clearContent();
  }

  if (expenses.length === 0) return;

  var rows = expenses.map(expenseToRow);
  sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);

  // Formato numérico
  try {
    sheet.getRange(2, 9, rows.length, 1).setNumberFormat("#,##0.00");
    sheet.getRange(2, 11, rows.length, 1).setNumberFormat("$#,##0.00");
  } catch(e) {}
}

function upsertSaleRow(sheet, sale) {
  var id = sale.id;
  if (!id) return;
  var lastRow = sheet.getLastRow();
  var newRowData = saleToRow(sale);

  if (lastRow <= 1) {
    sheet.appendRow(newRowData);
    return;
  }

  var ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (ids[i][0] === id) {
      sheet.getRange(i + 2, 1, 1, newRowData.length).setValues([newRowData]);
      return;
    }
  }

  // Si no se encontró, insertar como fila nueva al principio de los datos (fila 2) o al final
  sheet.appendRow(newRowData);
}

function upsertExpenseRow(sheet, expense) {
  var id = expense.id;
  if (!id) return;
  var lastRow = sheet.getLastRow();
  var newRowData = expenseToRow(expense);

  if (lastRow <= 1) {
    sheet.appendRow(newRowData);
    return;
  }

  var ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (ids[i][0] === id) {
      sheet.getRange(i + 2, 1, 1, newRowData.length).setValues([newRowData]);
      return;
    }
  }

  sheet.appendRow(newRowData);
}

function deleteRowById(sheet, targetId) {
  var lastRow = sheet.getLastRow();
  if (lastRow <= 1) return;

  var ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (ids[i][0] === targetId) {
      sheet.deleteRow(i + 2);
      return;
    }
  }
}
`;

/**
 * Enviar payload al Webhook de Google Apps Script.
 * Usamos mode: 'no-cors' con Content-Type text/plain para evitar que el navegador bloquee la petición preflight de CORS.
 */
async function postToWebhook(url: string, payload: any): Promise<boolean> {
  const cleanUrl = url.trim();
  if (!cleanUrl) return false;

  try {
    await fetch(cleanUrl, {
      method: 'POST',
      mode: 'no-cors',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(payload),
    });
    return true;
  } catch (err) {
    console.error('Error enviando datos al webhook de Google Sheets:', err);
    return false;
  }
}

/**
 * Prueba de conexión rápida con el Webhook.
 */
export async function testGoogleSheetsWebhook(url: string): Promise<{ ok: boolean; message: string }> {
  const cleanUrl = url.trim();
  if (!cleanUrl) {
    return { ok: false, message: 'La URL no puede estar vacía' };
  }

  if (!cleanUrl.startsWith('https://script.google.com/')) {
    return {
      ok: false,
      message: 'La URL debe comenzar con https://script.google.com/macros/s/...',
    };
  }

  try {
    // Realizamos la prueba enviando un ping
    const success = await postToWebhook(cleanUrl, {
      action: 'ping',
      timestamp: new Date().toISOString(),
    });

    if (success) {
      return {
        ok: true,
        message: '¡Conexión verificada! El Webhook recibió la señal correctamente.',
      };
    } else {
      return {
        ok: false,
        message: 'No se pudo conectar con el Webhook. Revisa la URL y los permisos.',
      };
    }
  } catch (err: any) {
    return {
      ok: false,
      message: err.message || 'Error de red al contactar el script de Google',
    };
  }
}

/**
 * Sincronizar todas las ventas y todos los gastos a Google Sheets en una sola llamada.
 */
export async function syncAllToGoogleSheets(
  webhookUrl: string,
  sales: Sale[],
  expenses: ExpenseItem[],
  config: CostDistributionConfig
): Promise<boolean> {
  return postToWebhook(webhookUrl, {
    action: 'sync_all',
    sales,
    expenses,
    config,
    timestamp: new Date().toISOString(),
  });
}

/**
 * Sincronizar una venta individual (creación o edición).
 */
export async function syncSaleToGoogleSheets(
  webhookUrl: string,
  sale: Sale,
  action: 'add_sale' | 'update_sale' = 'add_sale'
): Promise<boolean> {
  return postToWebhook(webhookUrl, {
    action,
    sale,
    timestamp: new Date().toISOString(),
  });
}

/**
 * Notificar eliminación de una venta en Google Sheets.
 */
export async function deleteSaleFromGoogleSheets(webhookUrl: string, saleId: string): Promise<boolean> {
  return postToWebhook(webhookUrl, {
    action: 'delete_sale',
    saleId,
    timestamp: new Date().toISOString(),
  });
}

/**
 * Sincronizar un gasto individual (creación o edición).
 */
export async function syncExpenseToGoogleSheets(
  webhookUrl: string,
  expense: ExpenseItem,
  action: 'add_expense' | 'update_expense' = 'add_expense'
): Promise<boolean> {
  return postToWebhook(webhookUrl, {
    action,
    expense,
    timestamp: new Date().toISOString(),
  });
}

/**
 * Notificar eliminación de un gasto en Google Sheets.
 */
export async function deleteExpenseFromGoogleSheets(webhookUrl: string, expenseId: string): Promise<boolean> {
  return postToWebhook(webhookUrl, {
    action: 'delete_expense',
    expenseId,
    timestamp: new Date().toISOString(),
  });
}
