// ---------- comprobantes electrónicos: boleta, factura y guía de remisión (XML UBL 2.1 de SUNAT) ----------
// Por ahora el XML se arma y se descarga SIN firma: el lugar de la firma (ext:ExtensionContent) queda vacío
// para cuando se conecte el envío a SUNAT con el certificado digital.
const COMP_TIPOS = {
  boleta: { codigo: "03", nombre: "Boleta de venta electrónica", corto: "Boleta", serieKey: "serieBoleta", serieDef: "B001" },
  factura: { codigo: "01", nombre: "Factura electrónica", corto: "Factura", serieKey: "serieFactura", serieDef: "F001" },
};
const GUIA_SERIE_DEF = "T001";
const BOLETA_DNI_DESDE = 700; // SUNAT pide el documento del cliente en boletas de más de S/ 700
const MOTIVOS_TRASLADO = [["01", "Venta"], ["14", "Venta sujeta a confirmación del comprador"], ["04", "Traslado entre establecimientos de la misma empresa"], ["02", "Compra"], ["13", "Otros"]];
const compSerie = tipo => String(S.settings[COMP_TIPOS[tipo].serieKey] || COMP_TIPOS[tipo].serieDef).toUpperCase();
const guiaSerie = () => String(S.settings.serieGuia || GUIA_SERIE_DEF).toUpperCase();
const compNumTxt = c => c ? c.serie + "-" + String(c.numero).padStart(8, "0") : "";
const compTipoDe = c => c && Object.keys(COMP_TIPOS).find(k => COMP_TIPOS[k].codigo === c.tipo);
// el negocio tiene lo mínimo para emitir: RUC válido, razón social y dirección
const compEmisorListo = (s = S.settings) => rucValido(s.ruc) && !!String(s.razonSocial || "").trim() && !!String(s.direccion || "").trim();

// ---------- correlativos ----------
// Número siguiente de una serie: el mayor de las notas cargadas y el último que usó este equipo.
// (Cuando se conecte SUNAT, el número lo debería dar el servidor para que dos equipos nunca repitan.)
const CORR_KEY = "mostrador.correlativos";
// por tienda: otra tienda abierta en el mismo equipo tiene sus propios números
function corrLeer() { try { return JSON.parse(localStorage.getItem(tiendaClave(CORR_KEY)) || "{}"); } catch { return {}; } }
function corrUsar(serie, numero) { const c = corrLeer(); if (!(n2(c[serie]) >= numero)) { c[serie] = numero; try { localStorage.setItem(tiendaClave(CORR_KEY), JSON.stringify(c)); } catch {} } }
function corrSiguiente(serie) {
  let max = n2(corrLeer()[serie]);
  S.notes.forEach(n => {
    if (n.comprobante && n.comprobante.serie === serie) max = Math.max(max, n2(n.comprobante.numero));
    (n.guias || []).forEach(g => { if (g.serie === serie) max = Math.max(max, n2(g.numero)); });
  });
  return max + 1;
}

// ---------- revisión antes de emitir ----------
// Devuelve el aviso que impide emitir el comprobante elegido, o "".
function compFalta(tipo, cliente, doc, total) {
  if (!COMP_TIPOS[tipo]) return "";
  if (!compEmisorListo()) return "Para emitir " + (tipo === "factura" ? "facturas" : "boletas") + " completa el RUC, la razón social y la dirección del negocio en Configuración.";
  const t = docTipo(doc);
  if (tipo === "factura") {
    if (t !== "RUC") return t === "RUC?" ? "El RUC del cliente tiene un error: revísalo." : "Para factura escribe el RUC del cliente (11 dígitos).";
    if (!String(cliente || "").trim()) return "Para factura escribe la razón social del cliente.";
  }
  if (tipo === "boleta") {
    if (t === "RUC?") return "El documento del cliente tiene un error: revísalo.";
    if (total > BOLETA_DNI_DESDE && !t) return "Las boletas de más de " + money(BOLETA_DNI_DESDE) + " necesitan el DNI y el nombre del cliente.";
    if (total > BOLETA_DNI_DESDE && !String(cliente || "").trim()) return "Las boletas de más de " + money(BOLETA_DNI_DESDE) + " necesitan el nombre del cliente.";
  }
  return "";
}
// Selector de comprobante en Nueva venta.
function compSelectorHtml(tipo) {
  const opts = [["nota", "Nota de venta"], ["boleta", "Boleta"], ["factura", "Factura"]];
  return `<div class="comp-field"><span id="d-comp-label">Comprobante</span><div class="seg comp-opts" role="group" aria-labelledby="d-comp-label">${opts.map(([k, l]) => `<button type="button" data-comp="${k}" aria-pressed="${(tipo || "nota") === k}">${l}</button>`).join("")}</div></div>`;
}

// ---------- montos con IGV ----------
// Reparte el total cobrado en cada línea (el descuento se prorratea) y separa valor de venta e IGV.
// Devuelve { lineas, gravada, exonerada, inafecta, igv, total, descuento }.
function compCalculo(n, s = S.settings) {
  const tasa = (Number(String(s.igvTasa || "18").replace(",", ".")) || 0) / 100;
  const conIgv = s.preciosConIgv !== false;
  const items = (n.items || []).filter(i => n2(i.precio) >= 0 && n2(i.cant) > 0);
  const descuento = round2(-(n.items || []).filter(i => n2(i.precio) < 0).reduce((a, i) => a + n2(i.cant) * n2(i.precio), 0));
  const bruto = round2(items.reduce((a, i) => a + n2(i.cant) * n2(i.precio), 0));
  const neto = round2(bruto - descuento);
  let resto = neto;
  const lineas = items.map((i, k) => {
    const p = i.productId && S.products.find(x => x.id === i.productId);
    const afect = i.igv || (p && p.igv) || "gravado";
    const codigo = (AFECTACION_IGV.find(a => a[0] === afect) || AFECTACION_IGV[0])[2];
    const grav = codigo === "10";
    const f = grav ? 1 + tasa : 1;
    const importeBruto = round2(n2(i.cant) * n2(i.precio));
    // lo cobrado en esta línea; la última se queda con el centavo que sobre del reparto
    const importe = k === items.length - 1 ? round2(resto) : round2(bruto ? importeBruto * neto / bruto : importeBruto);
    resto = round2(resto - importe);
    // con precios que ya incluyen IGV: valor = importe / 1.18; si no, el importe es el valor y el IGV va encima
    const valorBruto = conIgv ? round2(importeBruto / f) : importeBruto;
    const valor = conIgv ? round2(importe / f) : importe;
    const igv = grav ? (conIgv ? round2(importe - valor) : round2(valor * tasa)) : 0;
    const precioUnit = conIgv ? n2(i.precio) : n2(i.precio) * f; // precio con IGV de 1 unidad
    return { item: i, codigo, grav, cant: n2(i.cant), unidad: UNIDAD_SUNAT[i.unidad || (p && p.unidad)] || "NIU", codigoProducto: (p && p.codigo) || "", valorUnit: n2(i.precio) / (conIgv ? f : 1), precioUnit, valorBruto, valor, descuento: round2(valorBruto - valor), igv, total: round2(valor + igv) };
  });
  const suma = c => round2(lineas.filter(c).reduce((a, l) => a + l.valor, 0));
  const igv = round2(lineas.reduce((a, l) => a + l.igv, 0));
  const gravada = suma(l => l.codigo === "10"), exonerada = suma(l => l.codigo === "20"), inafecta = suma(l => l.codigo === "30");
  return { tasa, lineas, gravada, exonerada, inafecta, igv, descuento, total: round2(gravada + exonerada + inafecta + igv) };
}

// ---------- XML ----------
const xe = v => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const xm = v => n2(v).toFixed(2); // montos con 2 decimales
const xd = (v, max = 10) => n2(v).toFixed(max).replace(/\.?0+$/, "");
const XML_NS = `xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"`;
const XML_EXT = `<ext:UBLExtensions><ext:UBLExtension><ext:ExtensionContent/></ext:UBLExtension></ext:UBLExtensions>`;
// fecha y hora de Lima (SUNAT las toma así)
function fechaLima(iso) {
  const d = new Date(iso), p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(d).map(x => [x.type, x.value]));
  return { fecha: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}:${p.second}` };
}
// tipo de documento de identidad (catálogo 06 de SUNAT)
function docSunat(doc) {
  const d = String(doc || "").trim(), t = docTipo(d);
  if (t === "RUC") return { tipo: "6", num: d };
  if (t === "DNI") return { tipo: "1", num: d };
  if (d) return { tipo: "4", num: d }; // otro: carné de extranjería
  return { tipo: "0", num: "-" }; // cliente sin documento (boletas de hasta S/ 700)
}
const docId = (d, tag = "cbc:ID") => `<${tag} schemeID="${d.tipo}" schemeName="Documento de Identidad" schemeAgencyName="PE:SUNAT" schemeURI="urn:pe:gob:sunat:cpe:see:gem:catalogos:catalogo06">${xe(d.num)}</${tag}>`;
const firmaXml = s => `<cac:Signature><cbc:ID>${xe(s.ruc)}</cbc:ID><cac:SignatoryParty><cac:PartyIdentification><cbc:ID>${xe(s.ruc)}</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name><![CDATA[${cdata(s.razonSocial)}]]></cbc:Name></cac:PartyName></cac:SignatoryParty><cac:DigitalSignatureAttachment><cac:ExternalReference><cbc:URI>#SignatureSP</cbc:URI></cac:ExternalReference></cac:DigitalSignatureAttachment></cac:Signature>`;
const cdata = v => String(v ?? "").replace(/]]>/g, "]]]]><![CDATA[>");
const ubigeoTxt = u => /^\d{6}$/.test(String(u || "")) ? String(u) : "";
const TRIBUTO = { "10": ["1000", "IGV", "VAT"], "20": ["9997", "EXO", "VAT"], "30": ["9998", "INA", "FRE"] };
const tributoXml = cod => { const [id, nom, tipo] = TRIBUTO[cod]; return `<cac:TaxScheme><cbc:ID schemeName="Codigo de tributos" schemeAgencyName="PE:SUNAT" schemeURI="urn:pe:gob:sunat:cpe:see:gem:catalogos:catalogo05">${id}</cbc:ID><cbc:Name>${nom}</cbc:Name><cbc:TaxTypeCode>${tipo}</cbc:TaxTypeCode></cac:TaxScheme>`; };
const monedaSunat = s => (s.moneda || "S/") === "S/" ? "PEN" : (s.moneda === "$" || s.moneda === "US$") ? "USD" : "PEN";

// Boleta (03) o factura (01) en UBL 2.1.
function xmlComprobante(n, s = S.settings) {
  const c = n.comprobante, cal = compCalculo(n, s), cur = monedaSunat(s), A = v => `currencyID="${cur}"`;
  const { fecha, hora } = fechaLima(n.fecha);
  const cli = docSunat(n.doc);
  const cliNombre = String(n.cliente || "").trim() || (cli.tipo === "0" ? "CLIENTES VARIOS" : "-");
  const ub = ubigeoTxt(s.ubigeo);
  const subt = [["10", cal.gravada, cal.igv], ["20", cal.exonerada, 0], ["30", cal.inafecta, 0]].filter(([cod, base]) => cod === "10" ? base > 0 || !cal.exonerada && !cal.inafecta : base > 0);
  const lineas = cal.lineas.map((l, k) => `
  <cac:InvoiceLine>
    <cbc:ID>${k + 1}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="${l.unidad}" unitCodeListID="UN/ECE rec 20" unitCodeListAgencyName="United Nations Economic Commission for Europe">${xd(l.cant)}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount ${A()}>${xm(l.valor)}</cbc:LineExtensionAmount>
    <cac:PricingReference><cac:AlternativeConditionPrice><cbc:PriceAmount ${A()}>${xd(l.precioUnit)}</cbc:PriceAmount><cbc:PriceTypeCode listName="Tipo de Precio" listAgencyName="PE:SUNAT" listURI="urn:pe:gob:sunat:cpe:see:gem:catalogos:catalogo16">01</cbc:PriceTypeCode></cac:AlternativeConditionPrice></cac:PricingReference>${l.descuento > 0 ? `
    <cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:AllowanceChargeReasonCode listAgencyName="PE:SUNAT" listName="Cargo/descuento" listURI="urn:pe:gob:sunat:cpe:see:gem:catalogos:catalogo53">00</cbc:AllowanceChargeReasonCode><cbc:MultiplierFactorNumeric>${(l.descuento / l.valorBruto).toFixed(5)}</cbc:MultiplierFactorNumeric><cbc:Amount ${A()}>${xm(l.descuento)}</cbc:Amount><cbc:BaseAmount ${A()}>${xm(l.valorBruto)}</cbc:BaseAmount></cac:AllowanceCharge>` : ""}
    <cac:TaxTotal>
      <cbc:TaxAmount ${A()}>${xm(l.igv)}</cbc:TaxAmount>
      <cac:TaxSubtotal><cbc:TaxableAmount ${A()}>${xm(l.valor)}</cbc:TaxableAmount><cbc:TaxAmount ${A()}>${xm(l.igv)}</cbc:TaxAmount><cac:TaxCategory><cbc:Percent>${xd(l.grav ? cal.tasa * 100 : 0, 2)}</cbc:Percent><cbc:TaxExemptionReasonCode listAgencyName="PE:SUNAT" listName="Afectacion del IGV" listURI="urn:pe:gob:sunat:cpe:see:gem:catalogos:catalogo07">${l.codigo}</cbc:TaxExemptionReasonCode>${tributoXml(l.codigo)}</cac:TaxCategory></cac:TaxSubtotal>
    </cac:TaxTotal>
    <cac:Item><cbc:Description><![CDATA[${cdata(l.item.nombre)}]]></cbc:Description>${l.codigoProducto ? `<cac:SellersItemIdentification><cbc:ID>${xe(l.codigoProducto)}</cbc:ID></cac:SellersItemIdentification>` : ""}</cac:Item>
    <cac:Price><cbc:PriceAmount ${A()}>${xd(l.valorUnit)}</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" ${XML_NS}>
  ${XML_EXT}
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID>
  <cbc:CustomizationID>2.0</cbc:CustomizationID>
  <cbc:ID>${xe(c.serie)}-${n2(c.numero)}</cbc:ID>
  <cbc:IssueDate>${fecha}</cbc:IssueDate>
  <cbc:IssueTime>${hora}</cbc:IssueTime>
  <cbc:InvoiceTypeCode listID="0101" listAgencyName="PE:SUNAT" listName="Tipo de Documento" listURI="urn:pe:gob:sunat:cpe:see:gem:catalogos:catalogo01">${c.tipo}</cbc:InvoiceTypeCode>
  <cbc:Note languageLocaleID="1000"><![CDATA[${cdata(numeroALetras(cal.total, s.moneda || "S/"))}]]></cbc:Note>
  <cbc:DocumentCurrencyCode listID="ISO 4217 Alpha" listName="Currency" listAgencyName="United Nations Economic Commission for Europe">${cur}</cbc:DocumentCurrencyCode>
  <cbc:LineCountNumeric>${cal.lineas.length}</cbc:LineCountNumeric>
  ${firmaXml(s)}
  <cac:AccountingSupplierParty><cac:Party>
    <cac:PartyIdentification>${docId({ tipo: "6", num: s.ruc })}</cac:PartyIdentification>
    <cac:PartyName><cbc:Name><![CDATA[${cdata(s.negocio || s.razonSocial)}]]></cbc:Name></cac:PartyName>
    <cac:PartyLegalEntity>
      <cbc:RegistrationName><![CDATA[${cdata(s.razonSocial)}]]></cbc:RegistrationName>
      <cac:RegistrationAddress>${ub ? `<cbc:ID schemeName="Ubigeos" schemeAgencyName="PE:INEI">${ub}</cbc:ID>` : ""}<cbc:AddressTypeCode listAgencyName="PE:SUNAT" listName="Establecimientos anexos">${xe(s.codEstablecimiento || "0000")}</cbc:AddressTypeCode>${s.ciudad ? `<cbc:CityName><![CDATA[${cdata(s.ciudad)}]]></cbc:CityName>` : ""}<cac:AddressLine><cbc:Line><![CDATA[${cdata(s.direccion)}]]></cbc:Line></cac:AddressLine><cac:Country><cbc:IdentificationCode listID="ISO 3166-1" listAgencyName="United Nations Economic Commission for Europe" listName="Country">PE</cbc:IdentificationCode></cac:Country></cac:RegistrationAddress>
    </cac:PartyLegalEntity>
  </cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party>
    <cac:PartyIdentification>${docId(cli)}</cac:PartyIdentification>
    <cac:PartyLegalEntity><cbc:RegistrationName><![CDATA[${cdata(cliNombre)}]]></cbc:RegistrationName>${n.dirCliente ? `<cac:RegistrationAddress><cac:AddressLine><cbc:Line><![CDATA[${cdata(n.dirCliente)}]]></cbc:Line></cac:AddressLine></cac:RegistrationAddress>` : ""}</cac:PartyLegalEntity>
  </cac:Party></cac:AccountingCustomerParty>
  <cac:PaymentTerms><cbc:ID>FormaPago</cbc:ID><cbc:PaymentMeansID>Contado</cbc:PaymentMeansID></cac:PaymentTerms>
  <cac:TaxTotal>
    <cbc:TaxAmount ${A()}>${xm(cal.igv)}</cbc:TaxAmount>${subt.map(([cod, base, igv]) => `
    <cac:TaxSubtotal><cbc:TaxableAmount ${A()}>${xm(base)}</cbc:TaxableAmount><cbc:TaxAmount ${A()}>${xm(igv)}</cbc:TaxAmount><cac:TaxCategory>${tributoXml(cod)}</cac:TaxCategory></cac:TaxSubtotal>`).join("")}
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount ${A()}>${xm(cal.gravada + cal.exonerada + cal.inafecta)}</cbc:LineExtensionAmount>
    <cbc:TaxInclusiveAmount ${A()}>${xm(cal.total)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount ${A()}>${xm(cal.total)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>${lineas}
</Invoice>
`;
}

// Guía de remisión remitente (09) en UBL 2.1, formato GRE de SUNAT.
function xmlGuia(g, n, s = S.settings) {
  const { fecha, hora } = fechaLima(g.fecha);
  const dest = docSunat(g.destDoc);
  const ref = n && n.comprobante;
  const privado = g.modalidad === "02";
  const dir = (u, linea) => `<cbc:ID schemeAgencyName="PE:INEI" schemeName="Ubigeos">${xe(u)}</cbc:ID><cac:AddressLine><cbc:Line><![CDATA[${cdata(linea)}]]></cbc:Line></cac:AddressLine>`;
  const motivo = (MOTIVOS_TRASLADO.find(m => m[0] === g.motivo) || MOTIVOS_TRASLADO[0])[1];
  const lineas = (g.items || []).map((i, k) => {
    const p = i.productId && S.products.find(x => x.id === i.productId);
    return `
  <cac:DespatchLine>
    <cbc:ID>${k + 1}</cbc:ID>
    <cbc:DeliveredQuantity unitCode="${UNIDAD_SUNAT[i.unidad || (p && p.unidad)] || "NIU"}" unitCodeListID="UN/ECE rec 20" unitCodeListAgencyName="United Nations Economic Commission for Europe">${xd(i.cant)}</cbc:DeliveredQuantity>
    <cac:OrderLineReference><cbc:LineID>${k + 1}</cbc:LineID></cac:OrderLineReference>
    <cac:Item><cbc:Description><![CDATA[${cdata(i.nombre)}]]></cbc:Description>${p && p.codigo ? `<cac:SellersItemIdentification><cbc:ID>${xe(p.codigo)}</cbc:ID></cac:SellersItemIdentification>` : ""}</cac:Item>
  </cac:DespatchLine>`;
  }).join("");
  const conductor = privado && !g.m1l ? `
      <cac:DriverPerson>${docId({ tipo: "1", num: g.condDni })}<cbc:FirstName><![CDATA[${cdata(g.condNombres)}]]></cbc:FirstName><cbc:FamilyName><![CDATA[${cdata(g.condApellidos)}]]></cbc:FamilyName><cbc:JobTitle>Principal</cbc:JobTitle><cac:IdentityDocumentReference><cbc:ID>${xe(g.condLicencia)}</cbc:ID></cac:IdentityDocumentReference></cac:DriverPerson>` : "";
  const transportista = !privado ? `
      <cac:CarrierParty><cac:PartyIdentification>${docId({ tipo: "6", num: g.transRuc })}</cac:PartyIdentification><cac:PartyLegalEntity><cbc:RegistrationName><![CDATA[${cdata(g.transNombre)}]]></cbc:RegistrationName>${g.transMtc ? `<cbc:CompanyID>${xe(g.transMtc)}</cbc:CompanyID>` : ""}</cac:PartyLegalEntity></cac:CarrierParty>` : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<DespatchAdvice xmlns="urn:oasis:names:specification:ubl:schema:xsd:DespatchAdvice-2" ${XML_NS}>
  ${XML_EXT}
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID>
  <cbc:CustomizationID>2.0</cbc:CustomizationID>
  <cbc:ID>${xe(g.serie)}-${n2(g.numero)}</cbc:ID>
  <cbc:IssueDate>${fecha}</cbc:IssueDate>
  <cbc:IssueTime>${hora}</cbc:IssueTime>
  <cbc:DespatchAdviceTypeCode listAgencyName="PE:SUNAT" listName="Tipo de Documento" listURI="urn:pe:gob:sunat:cpe:see:gem:catalogos:catalogo01">09</cbc:DespatchAdviceTypeCode>${g.obs ? `
  <cbc:Note><![CDATA[${cdata(g.obs)}]]></cbc:Note>` : ""}${ref ? `
  <cac:AdditionalDocumentReference><cbc:ID>${xe(ref.serie)}-${n2(ref.numero)}</cbc:ID><cbc:DocumentTypeCode listAgencyName="PE:SUNAT" listName="Documento relacionado al transporte" listURI="urn:pe:gob:sunat:cpe:see:gem:catalogos:catalogo61">${ref.tipo}</cbc:DocumentTypeCode><cbc:DocumentType>${ref.tipo === "01" ? "Factura" : "Boleta de Venta"}</cbc:DocumentType><cac:IssuerParty><cac:PartyIdentification>${docId({ tipo: "6", num: s.ruc })}</cac:PartyIdentification></cac:IssuerParty></cac:AdditionalDocumentReference>` : ""}
  ${firmaXml(s)}
  <cac:DespatchSupplierParty><cac:Party><cac:PartyIdentification>${docId({ tipo: "6", num: s.ruc })}</cac:PartyIdentification><cac:PartyLegalEntity><cbc:RegistrationName><![CDATA[${cdata(s.razonSocial)}]]></cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:DespatchSupplierParty>
  <cac:DeliveryCustomerParty><cac:Party><cac:PartyIdentification>${docId(dest)}</cac:PartyIdentification><cac:PartyLegalEntity><cbc:RegistrationName><![CDATA[${cdata(g.destNombre || "-")}]]></cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:DeliveryCustomerParty>
  <cac:Shipment>
    <cbc:ID>SUNAT_Envio</cbc:ID>
    <cbc:HandlingCode listAgencyName="PE:SUNAT" listName="Motivo de traslado" listURI="urn:pe:gob:sunat:cpe:see:gem:catalogos:catalogo20">${xe(g.motivo)}</cbc:HandlingCode>
    <cbc:HandlingInstructions>${xe(motivo)}</cbc:HandlingInstructions>
    <cbc:GrossWeightMeasure unitCode="KGM">${n2(g.peso).toFixed(3)}</cbc:GrossWeightMeasure>${privado && g.m1l ? `
    <cbc:SpecialInstructions>SUNAT_Envio_IndicadorTrasladoVehiculoM1L</cbc:SpecialInstructions>` : ""}
    <cac:ShipmentStage>
      <cbc:TransportModeCode listName="Modalidad de traslado" listAgencyName="PE:SUNAT" listURI="urn:pe:gob:sunat:cpe:see:gem:catalogos:catalogo18">${g.modalidad}</cbc:TransportModeCode>
      <cac:TransitPeriod><cbc:StartDate>${xe(g.fechaTraslado)}</cbc:StartDate></cac:TransitPeriod>${transportista}${conductor}
    </cac:ShipmentStage>
    <cac:Delivery>
      <cac:DeliveryAddress>${dir(g.llegadaUbigeo, g.llegadaDir)}</cac:DeliveryAddress>
      <cac:Despatch><cac:DespatchAddress>${dir(g.partidaUbigeo, g.partidaDir)}</cac:DespatchAddress></cac:Despatch>
    </cac:Delivery>${privado && !g.m1l ? `
    <cac:TransportHandlingUnit><cac:TransportEquipment><cbc:ID>${xe(String(g.placa || "").toUpperCase().replace(/[^A-Z0-9]/g, ""))}</cbc:ID></cac:TransportEquipment></cac:TransportHandlingUnit>` : ""}
  </cac:Shipment>${lineas}
</DespatchAdvice>
`;
}
// nombre del archivo como lo pide SUNAT: RUC-TIPO-SERIE-NUMERO.xml
const xmlNombre = (tipo, serie, numero) => `${S.settings.ruc || "00000000000"}-${tipo}-${serie}-${n2(numero)}.xml`;
function descargarXmlComprobante(n) {
  if (!n || !n.comprobante) return;
  return saveFile(xmlNombre(n.comprobante.tipo, n.comprobante.serie, n.comprobante.numero), xmlComprobante(n));
}
function descargarXmlGuia(g, n) { return saveFile(xmlNombre("09", g.serie, g.numero), xmlGuia(g, n)); }

// ---------- guía de remisión: formulario ----------
let guiaNota = null;
function guiaDlg() {
  let d = $("#guiaDlg");
  if (d) return d;
  d = document.createElement("dialog");
  d.id = "guiaDlg"; d.className = "guia-dlg";
  document.body.append(d);
  d.addEventListener("click", e => {
    const t = e.target.closest("button"); if (!t) return;
    if (t.dataset.guiaCerrar !== undefined) { e.preventDefault(); return d.close(); }
    if (t.dataset.guiaModo) { e.preventDefault(); guiaFormModo(t.dataset.guiaModo); }
  });
  d.addEventListener("change", e => { if (e.target.id === "g-m1l") guiaFormModo($("#guiaDlg [data-guia-modo][aria-pressed=true]").dataset.guiaModo); });
  d.addEventListener("submit", e => { e.preventDefault(); guiaGuardar(); });
  return d;
}
function guiaFormModo(modo) {
  const d = $("#guiaDlg");
  d.querySelectorAll("[data-guia-modo]").forEach(b => b.setAttribute("aria-pressed", b.dataset.guiaModo === modo));
  const m1l = $("#g-m1l").checked;
  d.querySelector(".guia-publico").hidden = modo !== "01";
  d.querySelector(".guia-privado").hidden = modo !== "02";
  d.querySelector(".guia-vehiculo").hidden = modo !== "02" || m1l;
}
function abrirGuia(n) {
  if (!compEmisorListo()) return toast("Para hacer guías completa el RUC, la razón social y la dirección del negocio en Configuración.");
  guiaNota = n;
  const s = S.settings, d = guiaDlg();
  const hoy = fechaLima(new Date().toISOString()).fecha;
  const campo = (id, label, val = "", attrs = "") => `<label class="f"><span>${label}</span><input id="${id}" value="${esc(val)}" ${attrs}></label>`;
  const items = (n.items || []).filter(i => n2(i.precio) >= 0 && n2(i.cant) > 0);
  d.innerHTML = `<form method="dialog">
    <h2 style="margin:0">Guía de remisión <small class="muted">${esc(guiaSerie())}-${String(corrSiguiente(guiaSerie())).padStart(8, "0")}</small></h2>
    <p class="muted" style="margin:0">Para la venta ${esc(n.comprobante ? compNumTxt(n.comprobante) : folioTxt(n.folio))} · ${items.length} ${items.length === 1 ? "producto" : "productos"}</p>
    <div class="row2">${campo("g-fecha", "Fecha de traslado", hoy, 'type="date" required')}
      <label class="f"><span>Motivo</span><select id="g-motivo">${MOTIVOS_TRASLADO.map(([c, t]) => `<option value="${c}">${esc(t)}</option>`).join("")}</select></label></div>
    <fieldset class="guia-grupo"><legend>Destinatario</legend>
      <div class="row2">${campo("g-dest-nombre", "Nombre o razón social", n.cliente || "", "required")}${campo("g-dest-doc", "DNI o RUC", n.doc || "", 'inputmode="numeric" required')}</div></fieldset>
    <fieldset class="guia-grupo"><legend>Punto de partida</legend>
      <div class="guia-dir">${campo("g-par-dir", "Dirección", s.direccion || "", "required")}${campo("g-par-ubi", "Ubigeo", s.ubigeo || "", 'inputmode="numeric" maxlength="6" pattern="\\d{6}" required placeholder="150101"')}</div></fieldset>
    <fieldset class="guia-grupo"><legend>Punto de llegada</legend>
      <div class="guia-dir">${campo("g-lle-dir", "Dirección", n.dirCliente || "", "required")}${campo("g-lle-ubi", "Ubigeo", "", 'inputmode="numeric" maxlength="6" pattern="\\d{6}" required placeholder="150101"')}</div></fieldset>
    <div class="row2">${campo("g-peso", "Peso bruto total (kg)", "", 'inputmode="decimal" required placeholder="0.000"')}<span></span></div>
    <fieldset class="guia-grupo"><legend>Transporte</legend>
      <div class="seg" role="group" aria-label="Modalidad de transporte"><button type="button" data-guia-modo="02" aria-pressed="true">Privado (mi vehículo)</button><button type="button" data-guia-modo="01" aria-pressed="false">Público (empresa de transporte)</button></div>
      <div class="guia-privado"><label class="check"><input type="checkbox" id="g-m1l"> Vehículo pequeño (moto o auto, categoría M1 o L): no pide placa ni conductor</label></div>
      <div class="guia-vehiculo">
        <div class="row2">${campo("g-placa", "Placa del vehículo", "", 'placeholder="ABC123" style="text-transform:uppercase"')}${campo("g-cond-dni", "DNI del conductor", "", 'inputmode="numeric" maxlength="8"')}</div>
        <div class="row2">${campo("g-cond-nom", "Nombres del conductor")}${campo("g-cond-ape", "Apellidos del conductor")}</div>
        <div class="row2">${campo("g-cond-lic", "Licencia de conducir", "", 'placeholder="Q12345678"')}<span></span></div>
      </div>
      <div class="guia-publico" hidden>
        <div class="row2">${campo("g-tr-ruc", "RUC de la empresa de transporte", "", 'inputmode="numeric" maxlength="11"')}${campo("g-tr-nom", "Razón social del transportista")}</div>
        <div class="row2">${campo("g-tr-mtc", "Registro MTC (opcional)")}<span></span></div>
      </div>
    </fieldset>
    <label class="f"><span>Observaciones (opcional)</span><input id="g-obs"></label>
    <div class="actions"><button type="button" class="btn ghost" data-guia-cerrar>Cancelar</button><div class="r"><button class="btn primary" id="g-ok">Crear guía y descargar XML</button></div></div>
  </form>`;
  guiaFormModo("02");
  d.showModal();
}
async function guiaGuardar() {
  const n = guiaNota; if (!n) return;
  const v = id => String(($("#" + id) || {}).value || "").trim();
  const modalidad = $("#guiaDlg [data-guia-modo][aria-pressed=true]").dataset.guiaModo, m1l = $("#g-m1l").checked;
  const peso = Number(v("g-peso").replace(",", "."));
  const falta = !/^\d{6}$/.test(v("g-par-ubi")) || !/^\d{6}$/.test(v("g-lle-ubi")) ? "El ubigeo es el código de 6 números del distrito (por ejemplo 150101 = Lima)."
    : !(peso > 0) ? "Escribe el peso bruto total en kilos."
    : !docTipo(v("g-dest-doc")) || docTipo(v("g-dest-doc")) === "RUC?" ? "Revisa el DNI o RUC del destinatario."
    : modalidad === "01" && !rucValido(v("g-tr-ruc")) ? "Revisa el RUC de la empresa de transporte."
    : modalidad === "01" && !v("g-tr-nom") ? "Escribe la razón social del transportista."
    : modalidad === "02" && !m1l && !/^[A-Z0-9]{5,8}$/.test(v("g-placa").toUpperCase().replace(/[^A-Z0-9]/g, "")) ? "Escribe la placa del vehículo."
    : modalidad === "02" && !m1l && !/^\d{8}$/.test(v("g-cond-dni")) ? "Escribe el DNI del conductor (8 números)."
    : modalidad === "02" && !m1l && (!v("g-cond-nom") || !v("g-cond-ape") || !v("g-cond-lic")) ? "Completa nombres, apellidos y licencia del conductor."
    : "";
  if (falta) return toast(falta);
  const serie = guiaSerie(), numero = corrSiguiente(serie);
  const g = {
    id: uid(), serie, numero, fecha: new Date().toISOString(), fechaTraslado: v("g-fecha"), motivo: v("g-motivo"),
    destNombre: v("g-dest-nombre"), destDoc: v("g-dest-doc"), partidaDir: v("g-par-dir"), partidaUbigeo: v("g-par-ubi"),
    llegadaDir: v("g-lle-dir"), llegadaUbigeo: v("g-lle-ubi"), peso: Math.round(peso * 1000) / 1000,
    modalidad, m1l: modalidad === "02" && m1l, obs: v("g-obs"),
    ...(modalidad === "01" ? { transRuc: v("g-tr-ruc"), transNombre: v("g-tr-nom"), transMtc: v("g-tr-mtc") } : {}),
    ...(modalidad === "02" && !m1l ? { placa: v("g-placa").toUpperCase(), condDni: v("g-cond-dni"), condNombres: v("g-cond-nom"), condApellidos: v("g-cond-ape"), condLicencia: v("g-cond-lic") } : {}),
    items: (n.items || []).filter(i => n2(i.precio) >= 0 && n2(i.cant) > 0).map(i => ({ productId: i.productId || null, nombre: i.nombre, unidad: i.unidad || "und", cant: n2(i.cant) })),
    creadaPor: usuarioActual()?.nombre || "",
  };
  $("#g-ok").disabled = true;
  try {
    await putNote({ ...n, guias: [...(n.guias || []), g] });
    corrUsar(serie, numero);
    $("#guiaDlg").close();
    await descargarXmlGuia(g, n);
    toast("Guía " + compNumTxt(g) + " creada");
    renderNotas();
  } catch (err) { $("#g-ok").disabled = false; toast("No se pudo guardar la guía. " + failMsg(err)); }
}
