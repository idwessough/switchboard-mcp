use reqwest::{Client, RequestBuilder, Url, header::HeaderValue, redirect::Policy};
use schemars::JsonSchema;
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::Duration;

type Reply = Result<Value, &'static str>;
const PLACES: &str = "https://places.googleapis.com/v1/places";
const ROUTES: &str = "https://routes.googleapis.com/directions/v2:computeRoutes";
const BASIC: &str =
    "id,displayName,formattedAddress,rating,userRatingCount,googleMapsUri,attributions";
const MORE: &str = "internationalPhoneNumber,regularOpeningHours,websiteUri,primaryTypeDisplayName";
const INVALID: &str = "Unexpected Google Maps response.";
const NO_KEY: &str =
    "Link only. Configure GOOGLE_MAPS_API_KEY in the MCP server environment for live data.";

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Search {
    pub query: String,
    #[schemars(range(min = 1, max = 10))]
    pub limit: Option<u8>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Details {
    /// Business name and address. Include this even when supplying an ID for the link.
    pub query: String,
    /// Optional Google place ID from a search result.
    pub place_id: Option<String>,
}

#[derive(Deserialize, JsonSchema, Default)]
#[serde(rename_all = "lowercase")]
enum Mode {
    #[default]
    Driving,
    Walking,
    Bicycling,
    Transit,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Directions {
    origin: Option<String>,
    destination: String,
    mode: Option<Mode>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
enum Style {
    Roadmap,
    Satellite,
    Terrain,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct View {
    #[schemars(range(min = -90, max = 90))]
    latitude: f64,
    #[schemars(range(min = -180, max = 180))]
    longitude: f64,
    #[schemars(range(min = 0, max = 21))]
    zoom: Option<u8>,
    style: Option<Style>,
}

fn text(input: &str) -> Result<&str, &'static str> {
    let value = input.trim();
    if value.is_empty() || value.chars().count() > 200 || value.chars().any(char::is_control) {
        return Err("Supply a name or address of 1 to 200 characters.");
    }
    Ok(value)
}

fn link(path: &str, params: &[(&str, &str)]) -> Url {
    let mut url = Url::parse("https://www.google.com/maps/")
        .unwrap()
        .join(path)
        .unwrap();
    url.query_pairs_mut()
        .append_pair("api", "1")
        .extend_pairs(params);
    url
}

fn result(url: Url, status: &str, mut data: Value) -> Reply {
    if url.as_str().len() > 2048 {
        return Err("Shorten the input for a Google Maps link.");
    }
    data["url"] = json!(url.as_str());
    data["source"] = json!("Google Maps");
    data["status"] = json!(status);
    Ok(data)
}

pub fn view(input: View) -> Reply {
    let zoom = input.zoom.unwrap_or(14);
    if !(-90.0..=90.0).contains(&input.latitude)
        || !(-180.0..=180.0).contains(&input.longitude)
        || zoom > 21
    {
        return Err("Invalid coordinates or zoom.");
    }
    let center = format!("{},{}", input.latitude, input.longitude);
    let style = match input.style.unwrap_or(Style::Roadmap) {
        Style::Roadmap => "roadmap",
        Style::Satellite => "satellite",
        Style::Terrain => "terrain",
    };
    let url = link(
        "@",
        &[
            ("map_action", "map"),
            ("center", &center),
            ("zoom", &zoom.to_string()),
            ("basemap", style),
        ],
    );
    result(url, "link_only", json!({"label":center}))
}

#[derive(Clone)]
pub struct GoogleMaps {
    http: Client,
    key: Option<HeaderValue>,
}

impl GoogleMaps {
    pub fn new(key: Option<String>) -> anyhow::Result<Self> {
        let key = key
            .as_deref()
            .map(str::trim)
            .filter(|k| !k.is_empty())
            .map(HeaderValue::from_str)
            .transpose()?;
        let http = Client::builder()
            .https_only(true)
            .redirect(Policy::none())
            .timeout(Duration::from_secs(15))
            .build()?;
        Ok(Self { http, key })
    }

    async fn fetch(&self, request: RequestBuilder, fields: &str) -> Reply {
        let mut key = self.key.clone().ok_or(NO_KEY)?;
        key.set_sensitive(true);
        let mut response = request
            .header("X-Goog-Api-Key", key)
            .header("X-Goog-FieldMask", fields)
            .send()
            .await
            .map_err(|_| "Could not reach Google Maps.")?;
        match response.status().as_u16() {
            200 => (),
            400 => {
                return Err("Google rejected the request. Check the inputs and API configuration.");
            }
            401 | 403 => return Err("Check the Google Maps key, API permissions and billing."),
            404 => return Err("Place unavailable. Search again for a current place ID."),
            429 => return Err("Google Maps quota exceeded."),
            _ => return Err("Google Maps is unavailable."),
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| INVALID)? {
            if bytes.len() + chunk.len() > 1_048_576 {
                return Err(INVALID);
            }
            bytes.extend_from_slice(&chunk);
        }
        serde_json::from_slice(&bytes).map_err(|_| INVALID)
    }

    fn search_request(&self, query: &str, limit: u8, details: bool) -> (RequestBuilder, String) {
        let fields = if details {
            format!("{BASIC},{MORE}")
        } else {
            BASIC.to_owned()
        };
        let mask = fields
            .split(',')
            .map(|s| format!("places.{s}"))
            .collect::<Vec<_>>()
            .join(",");
        let request = self
            .http
            .post(format!("{PLACES}:searchText"))
            .json(&json!({"textQuery":query,"pageSize":limit}));
        (request, mask)
    }

    pub async fn search(&self, input: Search) -> Reply {
        let query = text(&input.query)?;
        let limit = input.limit.unwrap_or(5);
        if !(1..=10).contains(&limit) {
            return Err("Limit must be 1 to 10.");
        }
        let url = link("search/", &[("query", query)]);
        if self.key.is_none() {
            return result(url, "link_only", json!({"places":[],"message":NO_KEY}));
        }
        let (request, mask) = self.search_request(query, limit, false);
        let places = listings(self.fetch(request, &mask).await?, limit)?;
        result(url, status(&places), json!({"places":places}))
    }

    pub async fn details(&self, input: Details) -> Reply {
        let query = text(&input.query)?;
        let mut url = link("search/", &[("query", query)]);
        if let Some(id) = &input.place_id {
            if id.is_empty()
                || id.len() > 255
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
            {
                return Err("Invalid Google place ID.");
            }
            url.query_pairs_mut().append_pair("query_place_id", id);
        }
        if self.key.is_none() {
            return result(
                url,
                "link_only",
                json!({"business":null,"candidates":[],"message":NO_KEY}),
            );
        }
        let places = if let Some(id) = input.place_id {
            let data = self
                .fetch(
                    self.http.get(format!("{PLACES}/{id}")),
                    &format!("{BASIC},{MORE}"),
                )
                .await?;
            vec![listing(&data)?]
        } else {
            let (request, mask) = self.search_request(query, 5, true);
            listings(self.fetch(request, &mask).await?, 5)?
        };
        details_result(url, places)
    }

    pub async fn directions(&self, input: Directions) -> Reply {
        let destination = text(&input.destination)?;
        let origin = input.origin.as_deref().map(text).transpose()?;
        let (mode, travel) = match input.mode.unwrap_or_default() {
            Mode::Driving => ("driving", "DRIVE"),
            Mode::Walking => ("walking", "WALK"),
            Mode::Bicycling => ("bicycling", "BICYCLE"),
            Mode::Transit => ("transit", "TRANSIT"),
        };
        let mut url = link(
            "dir/",
            &[("destination", destination), ("travelmode", mode)],
        );
        let Some(origin) = origin else {
            return result(
                url,
                "link_only",
                json!({"routes":[],"message":"Supply an origin for travel times."}),
            );
        };
        url.query_pairs_mut().append_pair("origin", origin);
        if self.key.is_none() {
            return result(url, "link_only", json!({"routes":[],"message":NO_KEY}));
        }
        let request = self
            .http
            .post(ROUTES)
            .json(&route_body(origin, destination, travel));
        let reply = self
            .fetch(request, "routes.duration,routes.distanceMeters")
            .await?;
        route_result(url, reply)
    }
}

fn route_body(origin: &str, destination: &str, travel: &str) -> Value {
    let mut body = json!({"origin":{"address":origin},"destination":{"address":destination},"travelMode":travel});
    if travel == "DRIVE" {
        body["routingPreference"] = json!("TRAFFIC_AWARE");
    }
    body
}

fn status(items: &[Value]) -> &'static str {
    if items.is_empty() {
        "no_results"
    } else {
        "live"
    }
}

fn items<'a>(data: &'a Value, field: &str) -> Result<&'a [Value], &'static str> {
    let object = data.as_object().ok_or(INVALID)?;
    match object.get(field) {
        Some(Value::Array(rows)) => Ok(rows),
        None if object.is_empty() => Ok(&[]),
        _ => Err(INVALID),
    }
}

fn listing(row: &Value) -> Reply {
    let mut place = json!({"name":row["displayName"]["text"].as_str().ok_or(INVALID)?,
        "place_id":row["id"].as_str().ok_or(INVALID)?});
    for (name, value) in [
        ("rating", &row["rating"]),
        ("reviewCount", &row["userRatingCount"]),
        ("address", &row["formattedAddress"]),
        ("url", &row["googleMapsUri"]),
        ("category", &row["primaryTypeDisplayName"]["text"]),
        ("attributions", &row["attributions"]),
        ("phone", &row["internationalPhoneNumber"]),
        ("website", &row["websiteUri"]),
        ("hours", &row["regularOpeningHours"]["weekdayDescriptions"]),
    ] {
        if !value.is_null() {
            place[name] = value.clone();
        }
    }
    Ok(place)
}

fn listings(data: Value, limit: u8) -> Result<Vec<Value>, &'static str> {
    items(&data, "places")?
        .iter()
        .take(limit.into())
        .map(listing)
        .collect()
}

fn details_result(url: Url, mut places: Vec<Value>) -> Reply {
    let status = status(&places);
    let business = if places.len() == 1 {
        places.pop()
    } else {
        None
    };
    result(
        url,
        status,
        json!({"business":business,"candidates":places}),
    )
}

fn route_result(url: Url, data: Value) -> Reply {
    let mut routes = vec![];
    for row in items(&data, "routes")? {
        let seconds = row["duration"]
            .as_str()
            .and_then(|v| v.strip_suffix('s'))
            .and_then(|v| v.parse::<f64>().ok())
            .filter(|v| v.is_finite() && *v >= 0.0)
            .ok_or(INVALID)?;
        let meters = row["distanceMeters"].as_u64().ok_or(INVALID)?;
        routes.push(json!({"duration":format!("{} min",(seconds/60.0).ceil() as u64),"durationSeconds":seconds,
            "distanceMeters":meters,"distance":format!("{meters} m")}));
    }
    result(url, status(&routes), json!({"routes":routes}))
}

#[cfg(test)]
mod tests;
