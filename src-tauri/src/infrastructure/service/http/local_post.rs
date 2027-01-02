//! POST HTTP a un servidor local (el MCP de otra instancia de Synapse), sin dependencias.
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::time::Duration;

/// Separa `http://host:puerto/ruta` en dirección y ruta.
fn split_url(url: &str) -> Result<(String, String), String> {
    let rest = url
        .strip_prefix("http://")
        .ok_or_else(|| format!("Unsupported MCP URL: {url}"))?;
    let (addr, path) = match rest.find('/') {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, "/"),
    };
    Ok((addr.to_string(), path.to_string()))
}

/// Envía un mensaje JSON-RPC, con cabeceras extra y un tiempo máximo de espera, y devuelve el cuerpo
/// de la respuesta (vacío para notificaciones).
pub fn post_with(
    url: &str,
    body: &str,
    headers: &[(&str, &str)],
    timeout: Duration,
) -> Result<String, String> {
    let (addr, path) = split_url(url)?;
    let socket = addr
        .parse::<std::net::SocketAddr>()
        .map_err(|e| format!("Invalid address {addr}: {e}"))?;
    let mut stream = TcpStream::connect_timeout(&socket, Duration::from_secs(3))
        .map_err(|e| format!("Synapse is not responding at {addr}: {e}"))?;
    let _ = stream.set_read_timeout(Some(timeout));
    let extra: String = headers
        .iter()
        .map(|(k, v)| format!("{k}: {v}\r\n"))
        .collect();
    let request = format!(
        "POST {path} HTTP/1.1\r\nHost: {addr}\r\nContent-Type: application/json\r\n\
         Accept: application/json, text/event-stream\r\n{extra}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let map_io = |e: std::io::Error| {
        if matches!(
            e.kind(),
            std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
        ) {
            format!(
                "Timed out waiting for response from {addr} after {}s (the target Synapse window may be busy or waiting for confirmation)",
                timeout.as_secs()
            )
        } else {
            e.to_string()
        }
    };
    stream.write_all(request.as_bytes()).map_err(map_io)?;
    let mut reader = BufReader::new(stream);
    let mut length = 0usize;
    let mut has_content_length = false;
    let mut status = String::new();
    reader.read_line(&mut status).map_err(map_io)?;
    if !status.contains(" 200 ") && !status.contains(" 202 ") {
        return Err(format!("Respuesta MCP inesperada: {}", status.trim()));
    }
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).map_err(map_io)? == 0 || line.trim().is_empty() {
            break;
        }
        if let Some((k, v)) = line.split_once(':')
            && k.trim().eq_ignore_ascii_case("content-length")
            && let Ok(parsed) = v.trim().parse()
        {
            length = parsed;
            has_content_length = true;
        }
    }
    if has_content_length {
        let mut buf = vec![0u8; length];
        reader.read_exact(&mut buf).map_err(map_io)?;
        Ok(String::from_utf8_lossy(&buf).into_owned())
    } else if status.contains(" 202 ") {
        Ok(String::new())
    } else {
        let mut buf = Vec::new();
        reader.read_to_end(&mut buf).map_err(map_io)?;
        Ok(String::from_utf8_lossy(&buf).into_owned())
    }
}
