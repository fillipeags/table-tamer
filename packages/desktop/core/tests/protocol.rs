#![allow(clippy::unwrap_used)]

use serde_json::{json, Value};
use tt_core::protocol::{Message, Reply, Request};

fn recorded(version: &str) -> Vec<Value> {
    let path = format!(
        "{}/../../core/fixtures/client-{version}.json",
        env!("CARGO_MANIFEST_DIR")
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

#[test]
fn reads_every_recorded_message_and_writes_the_same_json() {
    for version in ["0.6.2", "0.7.0"] {
        for json in recorded(version).iter().skip(1) {
            let message: Message = serde_json::from_value(json.clone()).unwrap();
            assert_eq!(&serde_json::to_value(&message).unwrap(), json, "{version}");
        }
    }
}

#[test]
fn understands_every_recorded_reply() {
    for version in ["0.6.2", "0.7.0"] {
        let replies: Vec<Reply> = recorded(version)
            .iter()
            .filter(|json| json["type"] == "response")
            .map(|json| Reply::parse(json["payload"].clone()).unwrap())
            .collect();
        assert!(matches!(replies[0], Reply::DatabaseInfo(ref info) if info.table_count == 2));
        assert!(
            matches!(replies[1], Reply::TableList { ref tables } if tables[0].record_count == 1200)
        );
        assert!(
            matches!(replies[2], Reply::TableData(ref data) if data.rows.len() == 2 && data.total_count == 1200)
        );
        assert!(matches!(replies[3], Reply::Schema(ref schema) if schema.columns[1].is_indexed));
        assert!(matches!(replies[4], Reply::Sql(ref result) if result.row_count == 2));
        assert!(matches!(replies[5], Reply::RecordUpdated { success: true }));
        assert!(matches!(
            replies[6],
            Reply::RecordsDeleted { deleted_count: 1 }
        ));
        assert!(matches!(replies[7], Reply::Error { ref error, .. } if error.contains("nope")));
    }
}

#[test]
fn old_clients_have_no_capabilities() {
    let Message::Handshake { payload, .. } =
        serde_json::from_value(recorded("0.6.2")[0].clone()).unwrap()
    else {
        panic!("not a handshake");
    };
    assert_eq!(payload.app_name, "Demo");
    assert!(!payload.read_only);
    assert!(payload.capabilities.is_empty());
}

#[test]
fn new_clients_announce_capabilities() {
    let Message::Handshake { payload, .. } =
        serde_json::from_value(recorded("0.7.0")[0].clone()).unwrap()
    else {
        panic!("not a handshake");
    };
    assert_eq!(
        payload.capabilities,
        ["sql-args", "mark-pending", "internal-tables"]
    );
}

#[test]
fn ignores_unknown_fields_and_refuses_unknown_types() {
    let mut handshake = recorded("0.7.0")[0].clone();
    handshake["future"] = json!(1);
    handshake["payload"]["future"] = json!(1);
    assert!(serde_json::from_value::<Message>(handshake.clone()).is_ok());

    handshake["type"] = json!("telepathy");
    assert!(serde_json::from_value::<Message>(handshake).is_err());
    assert!(Reply::parse(json!({ "action": "telepathy" })).is_err());
}

#[test]
fn a_new_request_carries_the_envelope() {
    let message = Message::request(Request::GetSchema {
        table_name: "users".into(),
    });
    let json = serde_json::to_value(&message).unwrap();
    assert_eq!(json["version"], 1);
    assert_eq!(json["type"], "request");
    assert_eq!(
        json["payload"],
        json!({ "action": "get_schema", "tableName": "users" })
    );
    assert!(json["timestamp"].as_u64().unwrap() > 1_700_000_000_000);
    assert_eq!(json["id"].as_str().unwrap().len(), 36);
}

#[test]
fn numbers_do_not_change_on_the_way() {
    for text in ["14.168536774085865", "-23.55052", "0.1"] {
        let value: Value = serde_json::from_str(text).unwrap();
        assert_eq!(value.to_string(), text);
        assert_eq!(value.as_f64(), text.parse().ok());
    }
}
