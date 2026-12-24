use super::*;
use serde_json::json;

/// Two pages: one straight with a form, one turned by 90 degrees whose corner is not at zero.
fn paper(at: &Path) {
    let mut doc = Document::with_version("1.5");
    let root = doc.new_object_id();
    let font = doc.add_object(dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica" });
    let body = doc.add_object(Stream::new(dictionary! {}, b"BT /F1 18 Tf 72 720 Td (Modulo di iscrizione) Tj ET".to_vec()));
    let form = |doc: &mut Document, w: i64, ops: &[u8]| doc.add_object(Stream::new(dictionary! { "Type" => "XObject", "Subtype" => "Form", "BBox" => vec![0.into(), 0.into(), w.into(), w.into()] }, ops.to_vec()));
    let (on, off) = (form(&mut doc, 12, b"q 0 g 3 3 6 6 re f Q"), form(&mut doc, 12, b""));
    let states = |name: &str| dictionary! { "N" => dictionary! { name => on, "Off" => off } };
    let name = doc.add_object(dictionary! { "Subtype" => "Widget", "FT" => "Tx", "T" => Object::string_literal("nome"), "TU" => Object::string_literal("Nome e cognome"), "Rect" => vec![100.into(), 600.into(), 300.into(), 620.into()], "DA" => Object::string_literal("/Helv 0 Tf 0 g") });
    let code = doc.add_object(dictionary! { "Subtype" => "Widget", "FT" => "Tx", "T" => Object::string_literal("cf"), "Ff" => COMB, "MaxLen" => 16, "Rect" => vec![100.into(), 560.into(), 420.into(), 580.into()] });
    let note = doc.add_object(dictionary! { "Subtype" => "Widget", "FT" => "Tx", "T" => Object::string_literal("note"), "Ff" => MANY_LINES, "Rect" => vec![100.into(), 480.into(), 300.into(), 540.into()] });
    let yes = doc.add_object(dictionary! { "Subtype" => "Widget", "FT" => "Btn", "T" => Object::string_literal("privacy"), "AS" => "Off", "AP" => states("Accetto"), "Rect" => vec![100.into(), 450.into(), 112.into(), 462.into()] });
    let group = doc.new_object_id();
    let radio: Vec<Object> = [("A", 100), ("B", 140)].iter().map(|(n, x)| doc.add_object(dictionary! { "Subtype" => "Widget", "Parent" => group, "AS" => "Off", "AP" => states(n), "Rect" => vec![(*x).into(), 420.into(), (x + 12).into(), 432.into()] }).into()).collect();
    doc.objects.insert(group, dictionary! { "FT" => "Btn", "Ff" => RADIO, "T" => Object::string_literal("classe"), "Kids" => radio.clone() }.into());
    let pick = doc.add_object(dictionary! { "Subtype" => "Widget", "FT" => "Ch", "Ff" => 1i64 << 17, "T" => Object::string_literal("indirizzo"), "Opt" => vec![Object::Array(vec![Object::string_literal("log"), Object::string_literal("Logistica")]), Object::string_literal("Meccanica")], "Rect" => vec![100.into(), 390.into(), 220.into(), 408.into()] });
    let note_link = doc.add_object(dictionary! { "Subtype" => "Link", "Rect" => vec![0.into(), 0.into(), 10.into(), 10.into()] });
    let mut boxes: Vec<Object> = vec![name.into(), code.into(), note.into(), yes.into(), pick.into(), note_link.into()];
    boxes.extend(radio);
    let res = dictionary! { "Font" => dictionary! { "F1" => font } };
    let one = doc.add_object(dictionary! { "Type" => "Page", "Parent" => root, "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()], "Resources" => res.clone(), "Contents" => body, "Annots" => boxes });
    let two = doc.add_object(dictionary! { "Type" => "Page", "Parent" => root, "MediaBox" => vec![10.into(), 20.into(), 605.into(), 862.into()], "Rotate" => 90, "Resources" => res, "Contents" => body });
    doc.objects.insert(root, dictionary! { "Type" => "Pages", "Kids" => vec![one.into(), two.into()], "Count" => 2 }.into());
    let acro = doc.add_object(dictionary! { "Fields" => vec![name.into(), code.into(), note.into(), yes.into(), group.into(), pick.into()], "DA" => Object::string_literal("/Helv 11 Tf 0 g"), "XFA" => Object::string_literal("x") });
    let cat = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => root, "AcroForm" => acro });
    doc.trailer.set("Root", cat);
    doc.save(at).unwrap();
}
fn ask(v: serde_json::Value) -> Request {
    serde_json::from_value(v).unwrap()
}
fn content(doc: &Document, page: u32) -> String {
    String::from_utf8_lossy(&doc.get_page_content(doc.get_pages()[&page])).into_owned()
}

#[test]
fn a_form_is_read_and_filled() {
    let d = tempfile::tempdir().unwrap();
    let (a, b, c) = (d.path().join("a.pdf"), d.path().join("b.pdf"), d.path().join("c.pdf"));
    paper(&a);
    let f = fields(&open_pdf(&a).unwrap());
    assert_eq!(f.iter().map(|f| (f.name.as_str(), f.kind)).collect::<Vec<_>>(), [("nome", "text"), ("cf", "text"), ("note", "text"), ("privacy", "check"), ("indirizzo", "choice"), ("classe", "radio"), ("classe", "radio")]);
    assert_eq!((f[0].x, f[0].y, f[0].w, f[0].h, f[0].label.as_str()), (100.0, 222.0, 200.0, 20.0, "Nome e cognome"));
    assert!(f[1].comb && f[1].most == Some(16) && f[1].size == 11.0 && f[2].lines && f[4].options[0] == ("log".into(), "Logistica".into()));
    let fill = json!([
        { "id": f[0].id, "value": "Puthé Müller" }, { "id": f[1].id, "value": "RSSMRA80A01H501U-troppo" }, { "id": f[2].id, "value": "Una nota lunga che deve andare a capo più volte dentro la casella" },
        { "id": f[3].id, "value": "on" }, { "id": f[4].id, "value": "log" }, { "id": f[6].id, "value": "on" }, { "id": "999-0", "value": "x" }
    ]);
    // Still a form.
    let r = write(&ask(json!({ "source_path": a, "fields": fill, "open": true })), &b).unwrap();
    assert_eq!((r.filled, r.pages, r.note.is_none()), (6, 2, true));
    let doc = open_pdf(&b).unwrap();
    let g = fields(&doc);
    assert_eq!(g.iter().map(|f| f.value.as_str()).collect::<Vec<_>>(), ["Puthé Müller", "RSSMRA80A01H501U", "Una nota lunga che deve andare a capo più volte dentro la casella", "on", "log", "", "on"]);
    assert!(doc.catalog().unwrap().has(b"AcroForm") && !std::fs::read(&b).unwrap().windows(4).any(|w| w == b"/XFA"));
    // Changed back: a tick can also be taken away, and of a group only one is on.
    write(&ask(json!({ "source_path": b, "fields": [{ "id": g[3].id, "value": "" }, { "id": g[5].id, "value": "on" }], "open": true })), &c).unwrap();
    let h = fields(&open_pdf(&c).unwrap());
    assert_eq!((h[3].value.as_str(), h[5].value.as_str(), h[6].value.as_str()), ("", "on", ""));
    // Part of the paper: no boxes left, the link stays, and what was in them is drawn on the page.
    let r = write(&ask(json!({ "source_path": a, "fields": fill })), &c).unwrap();
    assert_eq!(r.filled, 6);
    let doc = open_pdf(&c).unwrap();
    assert!(fields(&doc).is_empty() && !doc.catalog().unwrap().has(b"AcroForm"));
    assert!(content(&doc, 1).contains("/NxA0 Do") && content(&doc, 1).contains("Modulo di iscrizione"));
    let left = doc.get_dictionary(doc.get_pages()[&1]).unwrap().get(b"Annots").and_then(Object::as_array).unwrap().len();
    assert_eq!(left, 1);
    if let Ok(to) = std::env::var("NEXUS_PAGES_OUT") {
        std::fs::copy(&a, Path::new(&to).join("form.pdf")).unwrap();
        std::fs::copy(&b, Path::new(&to).join("form-open.pdf")).unwrap();
        std::fs::copy(&c, Path::new(&to).join("form-flat.pdf")).unwrap();
    }
}

/// A box for a signature stays when the rest becomes paper, and goes when somebody has signed in it by hand.
#[test]
fn the_box_for_a_signature() {
    let d = tempfile::tempdir().unwrap();
    let (a, b) = (d.path().join("a.pdf"), d.path().join("b.pdf"));
    paper(&a);
    let mut doc = open_pdf(&a).unwrap();
    let up = doc.add_object(dictionary! { "FT" => "Sig", "T" => Object::string_literal("firma") });
    let sig = doc.add_object(dictionary! { "Subtype" => "Widget", "Parent" => up, "Rect" => vec![100.into(), 300.into(), 300.into(), 340.into()] });
    doc.get_dictionary_mut(up).unwrap().set("Kids", vec![Object::from(sig)]);
    let page = doc.get_pages()[&1];
    doc.get_dictionary_mut(page).unwrap().get_mut(b"Annots").unwrap().as_array_mut().unwrap().push(sig.into());
    let form = doc.catalog().unwrap().get(b"AcroForm").unwrap().as_reference().unwrap();
    doc.get_dictionary_mut(form).unwrap().get_mut(b"Fields").unwrap().as_array_mut().unwrap().push(up.into());
    doc.save(&a).unwrap();
    let f = fields(&open_pdf(&a).unwrap());
    let (name, firma) = (f.iter().find(|f| f.name == "nome").unwrap().id.clone(), f.iter().find(|f| f.kind == "sign").unwrap().id.clone());
    let fill = json!([{ "id": name, "value": "Puthe" }]);
    write(&ask(json!({ "source_path": a, "fields": fill })), &b).unwrap();
    let doc = open_pdf(&b).unwrap();
    assert_eq!(fields(&doc).iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), ["firma"]);
    let left = |doc: &Document| doc.get_dictionary(doc.catalog().unwrap().get(b"AcroForm").unwrap().as_reference().unwrap()).unwrap().get(b"Fields").unwrap().as_array().unwrap().len();
    assert_eq!(left(&doc), 1);
    write(&ask(json!({ "source_path": a, "fields": fill, "signed": [firma] })), &b).unwrap();
    let doc = open_pdf(&b).unwrap();
    assert!(fields(&doc).is_empty() && !doc.catalog().unwrap().has(b"AcroForm"));
    write(&ask(json!({ "source_path": a, "fields": fill, "signed": [firma], "open": true })), &b).unwrap();
    assert!(fields(&open_pdf(&b).unwrap()).iter().all(|f| f.kind != "sign"));
}

#[test]
fn words_drawings_and_pictures_go_where_they_were_put() {
    let d = tempfile::tempdir().unwrap();
    let (a, b, p) = (d.path().join("a.pdf"), d.path().join("b.pdf"), d.path().join("firma.png"));
    paper(&a);
    image::RgbaImage::from_fn(60, 20, |x, _| image::Rgba([10, 20, 160, if x < 30 { 255 } else { 0 }])).save(&p).unwrap();
    let items = json!([
        { "kind": "text", "page": 1, "x": 50, "y": 100, "size": 14, "lead": 17, "lines": ["Ravenna, 24/12/2026", "", "Città (prova) \\ 10 €"], "colour": "#0000FF" },
        { "kind": "text", "page": 1, "x": 545, "y": 800, "size": 10, "lead": 12, "lines": ["1 / 2"], "align": 1 },
        { "kind": "text", "page": 2, "x": 60, "y": 60, "size": 20, "lead": 24, "lines": ["Привет മലയാളം"], "bold": true },
        { "kind": "path", "page": 2, "d": "M100,100 L200,100 Q250 150 200,200 C180-10 20 30 100 200 Z", "colour": "#FFEE00", "opacity": 0.5, "marker": true },
        { "kind": "path", "page": 1, "d": "M10 10L20 20", "width": 2 },
        { "kind": "picture", "page": 2, "x": 300, "y": 400, "w": 120, "h": 40, "path": p },
        { "kind": "picture", "page": 1, "x": 300, "y": 700, "w": 120, "h": 40, "path": p }
    ]);
    let r = write(&ask(json!({ "source_path": a, "items": items, "word": "signed" })), &b).unwrap();
    assert_eq!((r.pages, r.touched, r.filled), (2, 2, 0));
    let doc = open_pdf(&b).unwrap();
    let one = content(&doc, 1);
    assert!(one.contains("1 0 0 1 50.00 742.00 Tm (Ravenna, 24/12/2026) Tj") && one.contains("1 0 0 1 50.00 708.00 Tm"), "{one}");
    assert!(one.contains(r"Citt\340 \(prova\) \\ 10 \200"));
    let two = content(&doc, 2);
    assert!(two.contains("0.00 1.00 -1.00 0.00 605.00 20.00 cm"), "{two}");
    // Letters no PDF font has are outlines; the picture is one object, used twice.
    assert!(two.contains(" c\n") && !two.contains("Tj ET\nBT"));
    assert_eq!(doc.objects.values().filter(|o| o.as_stream().is_ok_and(|s| s.dict.get(b"SMask").is_ok())).count(), 1);
    // The form of the file was not touched.
    assert_eq!(fields(&doc).len(), 7);
    if let Ok(to) = std::env::var("NEXUS_PAGES_OUT") {
        std::fs::copy(&b, Path::new(&to).join("written.pdf")).unwrap();
    }
}

#[test]
fn nonsense_is_refused() {
    let d = tempfile::tempdir().unwrap();
    let (a, b) = (d.path().join("a.pdf"), d.path().join("b.pdf"));
    paper(&a);
    let bad = |items: serde_json::Value| write(&ask(json!({ "source_path": a, "items": items })), &b).is_err();
    assert!(bad(json!([])));
    assert!(bad(json!([{ "kind": "text", "page": 9, "x": 0, "y": 0, "size": 10, "lead": 10, "lines": ["x"] }])));
    assert!(bad(json!([{ "kind": "text", "page": 1, "x": 0, "y": 0, "size": 9999, "lead": 10, "lines": ["x"] }])));
    for d in ["10 10 L 20 20", "L 1 1", "M 1", "M 1 1 L 1", "M1 1 E 5", "M 1 1 (hack) Tj", "Z", "M 1 1 L 1 1 1", "M 1e9 1"] {
        assert!(bad(json!([{ "kind": "path", "page": 1, "d": d }])), "{d}");
    }
    assert!(bad(json!([{ "kind": "picture", "page": 1, "x": 0, "y": 0, "w": 1, "h": 1, "path": "/non/esiste.png" }])));
    assert_eq!(path_ops("M0 0L10,10-5.5,3Z", 100.0).unwrap(), "0.00 100.00 m\n10.00 90.00 l\n-5.50 97.00 l\nh\n");
}
