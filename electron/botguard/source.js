import { BotGuardClient } from 'bgutils-js/botguard';
import { buildURL, GOOG_API_KEY } from 'bgutils-js/utils';
import { WebPoMinter } from 'bgutils-js/webpo';

export default async function (videoId, context, initialAttestationData, ytConfig) {
  const requestKey = 'O43z0dpjhgX20SCx4KAo';

  let challengeData = initialAttestationData.R;
  if (!challengeData.bgChallenge) throw new Error('Failed to get BotGuard challenge');

  let interpreterUrl = challengeData.bgChallenge.interpreterUrl?.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue;

  if (!interpreterUrl) {
    const challengeResponse = await fetch('https://www.youtube.com/youtubei/v1/att/get?prettyPrint=false&alt=json', {
      method: 'POST',
      headers: {
        Accept: '*/*',
        'Content-Type': 'application/json',
        'X-Goog-Visitor-Id': context.client.visitorData,
        'X-Youtube-Client-Version': context.client.clientVersion,
        'X-Youtube-Client-Name': '1'
      },
      body: JSON.stringify({
        engagementType: 'ENGAGEMENT_TYPE_UNBOUND',
        eacrToken: initialAttestationData.T,
        context
      })
    });
    if (!challengeResponse.ok) throw new Error(`att/get failed with status ${challengeResponse.status}`);
    challengeData = await challengeResponse.json();
    if (!challengeData.bgChallenge) throw new Error('Failed to get BotGuard challenge');
    interpreterUrl = challengeData.bgChallenge.interpreterUrl.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue;
  }

  if (interpreterUrl.startsWith('//')) interpreterUrl = `https:${interpreterUrl}`;

  const interpreterJavascript = await (await fetch(interpreterUrl)).text();
  if (!interpreterJavascript) throw new Error('Could not load VM.');

  window.yt = { config_: ytConfig };
  new Function(interpreterJavascript)();

  const botGuard = await BotGuardClient.create({
    program: challengeData.bgChallenge.program,
    globalName: challengeData.bgChallenge.globalName,
    globalObject: window
  });

  const webPoSignalOutput = [];
  const botGuardResponse = await botGuard.snapshot({ webPoSignalOutput }, 10_000);

  const integrityTokenResponse = await fetch(buildURL('GenerateIT', true), {
    method: 'POST',
    headers: {
      'content-type': 'application/json+protobuf',
      'x-goog-api-key': GOOG_API_KEY,
      'x-user-agent': 'grpc-web-javascript/0.1'
    },
    body: JSON.stringify([requestKey, botGuardResponse])
  });

  const response = await integrityTokenResponse.json();
  if (typeof response[0] !== 'string') throw new Error('Could not get integrity token');

  const minter = await WebPoMinter.create({ integrityToken: response[0] }, webPoSignalOutput);
  return await minter.mintAsWebsafeString(videoId);
}