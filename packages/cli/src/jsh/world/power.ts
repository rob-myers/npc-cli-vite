/** A command an option runs again, e.g. `sidestep` */
type Command = (ct: JshCli.RunArg) => AsyncGenerator<unknown>;

/**
 * An option in the bar's options menu from its first run on: `name`, checked whilst `isOn`, running `name on` or `off`.
 * `title` is its tooltip, e.g. "enable sidestepping". In place of a hud-toast, which it removes if one was kept
 */
export function powerOption(ct: JshCli.RunArg, name: string, title: string, command: Command, isOn: () => boolean) {
  ct.w.hud?.removeToast(name);
  ct.w.hud?.addOption(name, () => {
    const on = isOn();
    return { label: name, title, on, toggle: () => run(ct, name, command, on ? "off" : "on") };
  });
}

/** Runs `command` with `arg` as `ct` did, its lines written to that tty: its process may since have ended */
function run(ct: JshCli.RunArg, name: string, command: Command, arg: string) {
  const again = { api: ct.api, args: [arg], w: ct.w } as JshCli.RunArg; // never spread `ct`: a Proxy
  void (async () => {
    for await (const line of command(again)) ct.api.writeInfo(`${line}`);
  })().catch((e) => ct.api.writeInfo(`${name}: ${e instanceof Error ? e.message : e}`));
}
