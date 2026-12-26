import { net } from 'electron';

const chromiumFetch = (input, init) => net.fetch(input, { ...init, credentials: 'omit' });

let lib;
let ytPromise;
let playerPromise;

//const LOCALE = { lang: 'hi', location: 'IN' };

async function loadLib() {
    if (!lib) {
        lib = await import('youtubei.js');
        lib.Platform.shim.eval = async (data, env) => {
            const properties = [];
            if (env.n) properties.push(`n: exportedVars.nFunction("${env.n}")`);
            if (env.sig) properties.push(`sig: exportedVars.sigFunction("${env.sig}")`);
            const code = `${data.output}\nreturn { ${properties.join(', ')} }`;
            return new Function(code)();
        };
    }
    return lib;
}

export function getYT() {
    ytPromise ??= loadLib()
        .then(({ Innertube }) => Innertube.create({ generate_session_locally: true, retrieve_player: false, fetch: chromiumFetch })) //...LOCALE 
        .catch((e) => { ytPromise = undefined; throw e; });
    return ytPromise;
}

export function getPlayerYT() {
    playerPromise ??= loadLib()
        .then(({ Innertube }) => Innertube.create({ generate_session_locally: true, retrieve_player: true, fetch: chromiumFetch })) //...LOCALE 
        .catch((e) => { playerPromise = undefined; throw e; });
    return playerPromise;
}

export async function getVideoInfoClass() {
    return (await loadLib()).YT.VideoInfo;
}

export async function getConstants() {
    return (await loadLib()).Constants;
}