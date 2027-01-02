#!/usr/bin/perl
# Harmless programs for survive.mjs. Each notes its start
# and every size it is told in $WALL_LOG/<id>.log.
#   prog.pl lines  <id> [per second]   numbered lines (scripts/perf/lines.mjs' words)
#   prog.pl screen <id>                a full-screen program, redrawn 4 times a second
#   prog.pl inline <id>                lines above a 3-row box it redraws in place, as the AI CLIs do
#   prog.pl keys   <id>                echoes what is typed (the terminal's own echo)
use strict; use warnings; use Time::HiRes qw(time sleep);
$| = 1;
my ($kind, $id, $rate) = @ARGV; $rate ||= 10;
open(my $log, '>>', "$ENV{WALL_LOG}/$id.log") or die; select((select($log), $| = 1)[0]);
sub size { my $b = pack('S4', 0, 0, 0, 0); ioctl(STDOUT, 0x40087468, $b); my ($r, $c) = unpack('S4', $b); return ($c, $r) }
sub note { printf $log "%s %d %.3f %dx%d\n", $_[0], $$, time, size() }
note('start');
my $told = 0;
$SIG{WINCH} = sub { note('winch'); $told = 1 };
if ($kind eq 'keys') { print "type here\r\n"; while (1) { my $n = sysread(STDIN, my $b, 4096); last if defined $n && $n == 0 } exit }
my $n = 0;
if ($kind eq 'lines') {
  my $at = time;
  while (1) { my $due = int((time - $at) * $rate); while ($n < $due) { $n++; print "PLYPERF $id $n the quick brown fox jumps over the lazy dog\n" } sleep 0.05 }
}
if ($kind eq 'screen') {
  print "\e[?1049h\e[?25l"; $SIG{TERM} = $SIG{HUP} = sub { print "\e[?25h\e[?1049l"; exit };
  while (1) {
    my ($c, $r) = size(); $n++;
    my $out = "\e[H"; 
    for my $y (1 .. $r) {
      my $t = $y == 1 || $y == $r ? '#' x $c : '#' . sprintf("%-*.*s", $c - 2, $c - 2, " $id frame $n size ${c}x$r row $y") . '#';
      $out .= "\e[$y;1H$t";
    }
    print $out; sleep 0.25;
  }
}
# inline: the box is the last 3 rows, moved up and drawn again.
my $drawn = 0;
sub box { my ($c) = size(); print "\e[3A\r\e[J" if $drawn; print shift // ''; print "BOXTOP" . ('-' x ($c - 6)) . "\r\n> $id\r\nBOXEND" . ('-' x ($c - 6)) . "\r\n"; $drawn = 1 }
while (1) { $n++; box("PLYPERF $id $n working on it\r\n"); my $until = time + 1 / $rate; while ((my $left = $until - time) > 0) { sleep $left; if ($told) { $told = 0; box() } } }
