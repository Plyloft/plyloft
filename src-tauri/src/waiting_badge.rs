//! Card 4.4: the number of things that wait, on Plyloft's icon beside the
//! clock on Windows, where an icon has no text of its own. Drawn here, over
//! the app's icon, so it needs no font and no picture for each number. The
//! Mac's menu bar takes text ([`title`], `menu_bar.rs`).

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::menu::{Menu, MenuItem};
use tauri::{AppHandle, Wry};

/// A click on the icon while something waits: the page goes there.
pub const PRESSED: &str = "tray://waiting";

/// Card 4.5: what that click does, as the first line of the icon's menu, on
/// both systems: the keyboard and a screen reader may not reach the click. No
/// name and no question: other people see the screen.
pub const GO: &str = "tray-go-waiting";
const GO_LABEL: &str = "Go to what\u{2019}s waiting";

/// Whether the click goes anywhere, and so whether the line is there.
pub fn goes(count: u32, numbered: bool) -> bool {
    numbered && count > 0
}

/// The line, in the menu only while something waits.
pub struct GoLine {
    menu: Menu<Wry>,
    line: MenuItem<Wry>,
    there: AtomicBool,
}

impl GoLine {
    pub fn new(app: &AppHandle, menu: &Menu<Wry>) -> tauri::Result<Self> {
        Ok(Self {
            menu: menu.clone(),
            line: MenuItem::with_id(app, GO, GO_LABEL, true, None::<&str>)?,
            there: AtomicBool::new(false),
        })
    }

    pub fn show(&self, yes: bool) -> tauri::Result<()> {
        turn(&self.there, yes, || {
            if yes {
                self.menu.insert(&self.line, 0)
            } else {
                self.menu.remove(&self.line)
            }
        })
    }
}

/// Once for each change; one that failed is tried again at the next count.
fn turn<E>(is: &AtomicBool, to: bool, change: impl FnOnce() -> Result<(), E>) -> Result<(), E> {
    if is.load(Ordering::Relaxed) == to {
        return Ok(());
    }
    change()?;
    is.store(to, Ordering::Relaxed);
    Ok(())
}

/// The Wall's orange (`--wall-turn` of the light look): the icon is light in
/// both of Windows' looks.
pub const TURN: [u8; 3] = [0xB8, 0x4A, 0x0A];
const DIGITS: [u8; 3] = [0xFF, 0xFF, 0xFF];

/// Beside the icon in the Mac's menu bar; none while nothing waits.
#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
pub fn title(count: u32) -> Option<String> {
    match count {
        0 => None,
        1..=99 => Some(count.to_string()),
        _ => Some("99+".to_string()),
    }
}

/// On the icon there is room for one figure.
pub fn on_icon(count: u32) -> String {
    if count > 9 {
        "9+".to_string()
    } else {
        count.to_string()
    }
}

/// What Windows' icon shows. `numbered`: the Wall is on, with its setting;
/// without it the icon is the one it was before the Wall.
#[derive(Debug, PartialEq, Eq)]
pub enum Face {
    Plain,
    Dot,
    Number(String),
}

pub fn face(count: u32, numbered: bool) -> Face {
    match (count, numbered) {
        (0, _) => Face::Plain,
        (_, false) => Face::Dot,
        (_, true) => Face::Number(on_icon(count)),
    }
}

/// The icon's tooltip: the count while anything waits, else whether Plyloft is
/// still running behind a closed window.
pub fn tooltip(waiting: u32, hidden: bool) -> String {
    if waiting > 0 {
        format!("Plyloft \u{2014} {waiting} waiting")
    } else if hidden {
        "Plyloft \u{2014} still running".to_string()
    } else {
        "Plyloft".to_string()
    }
}

/// The Mac icon's name for a screen reader.
#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
pub fn spoken(waiting: u32) -> String {
    if waiting > 0 {
        format!("Plyloft, {waiting} waiting")
    } else {
        "Plyloft".to_string()
    }
}

type Line = Vec<(f32, f32)>;

/// Part of an ellipse, in degrees, clockwise from the right.
fn arc(cx: f32, cy: f32, rx: f32, ry: f32, from: f32, to: f32) -> Line {
    (0..=24)
        .map(|i| {
            let a = (from + (to - from) * i as f32 / 24.0).to_radians();
            (cx + rx * a.cos(), cy + ry * a.sin())
        })
        .collect()
}

/// The middle lines of a figure's strokes, one high and `WIDE` wide.
fn strokes(figure: char) -> Vec<Line> {
    let six = || {
        vec![
            arc(0.3, 0.68, 0.3, 0.32, 0.0, 360.0),
            vec![
                (0.0, 0.68),
                (0.03, 0.47),
                (0.12, 0.27),
                (0.25, 0.11),
                (0.42, 0.0),
            ],
        ]
    };
    match figure {
        '1' => vec![vec![(0.08, 0.2), (0.34, 0.0), (0.34, 1.0)]],
        '2' => {
            let mut line = arc(0.29, 0.29, 0.28, 0.29, 190.0, 395.0);
            line.extend([(0.0, 1.0), (0.6, 1.0)]);
            vec![line]
        }
        '3' => vec![
            arc(0.27, 0.25, 0.27, 0.25, 200.0, 450.0),
            arc(0.27, 0.74, 0.32, 0.26, 270.0, 520.0),
        ],
        '4' => vec![vec![(0.46, 1.0), (0.46, 0.0), (0.0, 0.7), (0.64, 0.7)]],
        '5' => {
            let mut line = vec![(0.55, 0.0), (0.09, 0.0), (0.05, 0.45)];
            line.extend(arc(0.27, 0.68, 0.33, 0.32, 225.0, 515.0));
            vec![line]
        }
        '6' => six(),
        '7' => vec![vec![(0.0, 0.0), (0.6, 0.0), (0.2, 1.0)]],
        '8' => vec![
            arc(0.3, 0.24, 0.25, 0.24, 0.0, 360.0),
            arc(0.3, 0.74, 0.31, 0.26, 0.0, 360.0),
        ],
        '9' => six()
            .into_iter()
            .map(|line| line.into_iter().map(|(x, y)| (0.6 - x, 1.0 - y)).collect())
            .collect(),
        '+' => vec![
            vec![(0.05, 0.5), (0.55, 0.5)],
            vec![(0.3, 0.25), (0.3, 0.75)],
        ],
        _ => vec![arc(0.3, 0.5, 0.3, 0.5, 0.0, 360.0)],
    }
}
const WIDE: f32 = 0.6;
/// From one figure's middle lines to the next one's, and a stroke's half.
const GAP: f32 = 0.3;
const HALF: f32 = 0.105;

fn far((x, y): (f32, f32), (ax, ay): (f32, f32), (bx, by): (f32, f32)) -> f32 {
    let (dx, dy) = (bx - ax, by - ay);
    let long = dx * dx + dy * dy;
    let t = if long == 0.0 {
        0.0
    } else {
        (((x - ax) * dx + (y - ay) * dy) / long).clamp(0.0, 1.0)
    };
    ((x - ax - t * dx).powi(2) + (y - ay - t * dy).powi(2)).sqrt()
}

/// `base` (`width`×`height` RGBA) with the number over its bottom-right
/// corner, as large as the dot it stands for (`windows_shell::with_dot`), so
/// the sign shows as much of itself.
pub fn with_number(base: &[u8], width: u32, height: u32, count: u32) -> Vec<u8> {
    let words = on_icon(count);
    let side = width.min(height) as f32;
    let figures = words.chars().count() as f32;
    let high = side * 9.0 / 16.0;
    let tall = high * 0.62;
    let long = tall * (WIDE * figures + GAP * (figures - 1.0));
    let wide = high.max(long + high * 0.42);
    let (left, top) = (width as f32 - wide, height as f32 - high);
    let (first, over) = (left + (wide - long) / 2.0, top + (high - tall) / 2.0);
    let lines: Vec<Line> = words
        .chars()
        .enumerate()
        .flat_map(|(i, c)| {
            let x = first + i as f32 * tall * (WIDE + GAP);
            strokes(c).into_iter().map(move |line| {
                line.into_iter()
                    .map(|(px, py)| (x + px * tall, over + py * tall))
                    .collect::<Line>()
            })
        })
        .collect();
    let round = high / 2.0;
    let mut out = base.to_vec();
    for y in 0..height {
        for x in 0..width {
            let at = (x as f32 + 0.5, y as f32 + 0.5);
            let shape = far(
                at,
                (left + round, top + round),
                (width as f32 - round, top + round),
            );
            let a = (round - shape + 0.5).clamp(0.0, 1.0);
            if a == 0.0 {
                continue;
            }
            let ink = lines
                .iter()
                .flat_map(|line| line.windows(2))
                .map(|two| far(at, two[0], two[1]))
                .fold(f32::MAX, f32::min);
            let ink = (HALF * tall - ink + 0.5).clamp(0.0, 1.0);
            let i = ((y * width + x) * 4) as usize;
            let under = out[i + 3] as f32 / 255.0;
            // Source over, on straight (unpremultiplied) alpha.
            let whole = a + under * (1.0 - a);
            for k in 0..3 {
                let colour = DIGITS[k] as f32 * ink + TURN[k] as f32 * (1.0 - ink);
                out[i + k] =
                    ((colour * a + out[i + k] as f32 * under * (1.0 - a)) / whole).round() as u8;
            }
            out[i + 3] = (whole * 255.0).round() as u8;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_number_only_while_something_waits_and_never_a_long_one() {
        assert_eq!(title(0), None);
        assert_eq!(title(2).as_deref(), Some("2"));
        assert_eq!(title(99).as_deref(), Some("99"));
        assert_eq!(title(100).as_deref(), Some("99+"));
        assert_eq!([1, 9, 10, 250].map(on_icon), ["1", "9", "9+", "9+"]);
    }

    #[test]
    fn the_menus_line_is_there_only_while_a_click_goes_somewhere() {
        assert!(goes(1, true) && goes(12, true));
        assert!(!goes(0, true), "nothing waits");
        assert!(!goes(3, false), "without the Wall the menu is the one it was");
    }

    #[test]
    fn the_menus_line_is_never_there_twice_and_a_failed_change_is_tried_again() {
        let is = AtomicBool::new(false);
        let mut done = Vec::new();
        for to in [false, true, true, false, false, true] {
            turn(&is, to, || Ok::<_, ()>(done.push(to))).unwrap();
        }
        assert_eq!(done, [true, false, true]);
        assert_eq!(turn(&is, false, || Err("no")), Err("no"));
        let mut again = false;
        turn(&is, false, || Ok::<_, ()>(again = true)).unwrap();
        assert!(again);
    }

    #[test]
    fn without_the_wall_windows_icon_is_the_one_it_was() {
        assert_eq!(
            [0, 1, 12].map(|n| face(n, false)),
            [Face::Plain, Face::Dot, Face::Dot]
        );
        assert_eq!(face(0, true), Face::Plain);
        assert_eq!(face(3, true), Face::Number("3".into()));
        assert_eq!(face(12, true), face(40, true), "nothing to draw again");
    }

    #[test]
    fn the_tooltip_says_the_count_else_whether_ply_is_still_running() {
        assert_eq!(tooltip(0, false), "Plyloft");
        assert_eq!(tooltip(0, true), "Plyloft \u{2014} still running");
        assert_eq!(tooltip(3, false), "Plyloft \u{2014} 3 waiting");
        assert_eq!(tooltip(1, true), "Plyloft \u{2014} 1 waiting");
    }

    #[test]
    fn a_screen_reader_hears_the_count_only_while_something_waits() {
        assert_eq!([0, 1, 120].map(spoken), ["Plyloft", "Plyloft, 1 waiting", "Plyloft, 120 waiting"]);
    }

    #[test]
    fn the_number_is_the_walls_orange_in_the_corner_and_the_rest_is_the_icon() {
        for side in [16u32, 32, 64] {
            let base = vec![0x80u8; (side * side * 4) as usize];
            let mut seen = Vec::new();
            for count in 1..=10 {
                let out = with_number(&base, side, side, count);
                assert_eq!(out.len(), base.len());
                let px = |x: u32, y: u32| &out[((y * side + x) * 4) as usize..][..4];
                // Its upper third, where the sign is, and the left edge.
                assert!(
                    (0..side).all(|x| (0..side / 3).all(|y| px(x, y) == [0x80; 4])),
                    "{side}: {count}"
                );
                assert!((0..side).all(|y| px(0, y) == [0x80; 4]), "{side}: {count}");
                let of = |c: [u8; 3]| {
                    out.chunks(4)
                        .filter(|p| p[..3] == c && p[3] == 0xFF)
                        .count()
                };
                assert!(
                    of(TURN) > 0 && of(DIGITS) + of(TURN) < (side * side) as usize / 2,
                    "{side}: {count}"
                );
                assert!(!seen.contains(&out), "{side}: {count} looks like another");
                seen.push(out);
            }
        }
    }
}
