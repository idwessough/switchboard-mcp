use super::*;

fn url() -> Url {
    link("search/", &[("query", "coffee")])
}

#[tokio::test]
async fn no_credentials_and_no_origin_are_link_only() {
    let maps = GoogleMaps::new(Some("  ".into())).unwrap();
    let result = maps
        .search(Search {
            query: "A&B #3 + Café".into(),
            limit: None,
        })
        .await
        .unwrap();
    assert_eq!(result["status"], "link_only");
    assert_eq!(result["places"], json!([]));
    let url = Url::parse(result["url"].as_str().unwrap()).unwrap();
    assert_eq!(url.query_pairs().last().unwrap().1, "A&B #3 + Café");
    let maps = GoogleMaps::new(Some("test-key".into())).unwrap();
    let route = maps
        .directions(Directions {
            origin: None,
            destination: "Paris".into(),
            mode: None,
        })
        .await
        .unwrap();
    assert_eq!(route["status"], "link_only");
}

#[tokio::test]
async fn invalid_input_fails_before_network() {
    let maps = GoogleMaps::new(None).unwrap();
    for query in ["  ", "a\nb", &"x".repeat(201)] {
        assert!(
            maps.search(Search {
                query: query.into(),
                limit: None
            })
            .await
            .is_err()
        );
    }
    assert!(
        maps.search(Search {
            query: "Paris".into(),
            limit: Some(11)
        })
        .await
        .is_err()
    );
    assert!(
        maps.details(Details {
            query: "Paris".into(),
            place_id: Some("../bad?key=x".into())
        })
        .await
        .is_err()
    );
    assert!(serde_json::from_value::<Search>(json!({"query":"x","url":"other"})).is_err());
    assert!(
        view(View {
            latitude: 91.0,
            longitude: 0.0,
            zoom: None,
            style: None
        })
        .is_err()
    );
}

#[test]
fn places_request_is_scoped() {
    let maps = GoogleMaps::new(Some("test-key".into())).unwrap();
    let (request, fields) = maps.search_request("coffee", 3, false);
    let request = request.build().unwrap();
    assert_eq!(
        request.url().as_str(),
        "https://places.googleapis.com/v1/places:searchText"
    );
    assert_eq!(
        serde_json::from_slice::<Value>(request.body().unwrap().as_bytes().unwrap()).unwrap(),
        json!({"textQuery":"coffee","pageSize":3})
    );
    assert!(fields.contains("places.rating"));
    assert!(!fields.contains("Phone"));
    assert!(
        maps.search_request("coffee", 3, true)
            .1
            .contains("places.regularOpeningHours")
    );
}

#[test]
fn exact_and_ambiguous_details() {
    let place = json!({"displayName":{"text":"Cafe"},"id":"ABC","rating":4.3,"userRatingCount":92,
        "attributions":[{"provider":"Example"}],"regularOpeningHours":{"weekdayDescriptions":["Monday 8-5"]}});
    let data = json!({"places":[place,{"displayName":{"text":"Other"},"id":"DEF"}]});
    let exact = details_result(url(), listings(data.clone(), 1).unwrap()).unwrap();
    assert_eq!(exact["business"]["rating"], 4.3);
    assert_eq!(exact["business"]["reviewCount"], 92);
    assert_eq!(exact["business"]["hours"][0], "Monday 8-5");
    assert_eq!(exact["business"]["attributions"][0]["provider"], "Example");
    let ambiguous = details_result(url(), listings(data, 5).unwrap()).unwrap();
    assert_eq!(ambiguous["business"], Value::Null);
    assert_eq!(ambiguous["candidates"][1]["place_id"], "DEF");
    assert!(ambiguous["candidates"][1].get("rating").is_none());
    assert!(listings(json!({"places":"bad"}), 5).is_err());
    assert_eq!(
        details_result(url(), listings(json!({}), 5).unwrap()).unwrap()["status"],
        "no_results"
    );
}

#[test]
fn durations_and_distances() {
    assert_eq!(
        route_body("A", "B", "DRIVE")["routingPreference"],
        "TRAFFIC_AWARE"
    );
    assert!(
        route_body("A", "B", "TRANSIT")
            .get("routingPreference")
            .is_none()
    );
    let data = json!({"routes":[{"duration":"601.5s","distanceMeters":2071}]});
    let response = route_result(url(), data).unwrap();
    assert_eq!(response["routes"][0]["duration"], "11 min");
    assert_eq!(response["routes"][0]["distanceMeters"], 2071);
    assert_eq!(
        route_result(url(), json!({})).unwrap()["status"],
        "no_results"
    );
    assert!(route_result(url(), json!({"routes":[{"duration":"unknown"}]})).is_err());
}
