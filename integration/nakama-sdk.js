const VERSION = '1.0.0';
const keys = ['bbs','session_id','ticket','game_id','game_version','game_code','protocol_version'];

export class NakamaGame {
  static version = VERSION;
  static init({gameCode,gameVersion,allowedBbsOrigins}) {
    const url=new URL(location.href);
    const params=new URLSearchParams(url.hash.slice(1));
    if (!keys.some(key=>params.has(key))) return new NakamaGame(null);
    url.hash='';
    history.replaceState(history.state,'',url.pathname+url.search);
    const origin=params.get('bbs');
    const session=params.get('session_id')??'';
    const ticket=params.get('ticket')??'';
    const id=Number(params.get('game_id'));
    if (!keys.every(key=>params.getAll(key).length===1) || !allowedBbsOrigins.includes(origin) ||
      new URL(origin).origin!==origin ||
      !/^https:\/\//.test(origin) && !(origin===location.origin && /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(origin)) ||
      !/^[a-f0-9]{48}$/.test(session) || !/^[a-f0-9]{64}$/.test(ticket) ||
      !Number.isSafeInteger(id) || id<1 || params.get('game_code')!==gameCode ||
      params.get('game_version')!==gameVersion || params.get('protocol_version')!=='1') {
      throw new Error('なかまひろばの連携情報が無効です。BBSから開き直してください。');
    }
    return new NakamaGame({origin,session,ticket,id,gameVersion});
  }

  #link;
  #state;
  #submitted;
  constructor(link) {
    this.#link=link;
    this.#state=link?'ready':'standalone';
  }
  get isLinked() {return this.#link!==null;}
  get state() {return this.#state;}
  getReturnUrl() {return this.#link ? this.#link.origin+'/' : null;}

  async #send(action,payload) {
    let response;
    try {
      response=await fetch(this.#link.origin+'/api/v1/game/'+action,{
        method:'POST',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
        headers:{Authorization:'Bearer '+this.#link.ticket,'Content-Type':'application/json'},
        body:JSON.stringify({...payload,session_id:this.#link.session,protocol_version:1}),
        signal:AbortSignal.timeout(15000),
      });
    } catch (error) {
      const timeout=error?.name==='TimeoutError';
      throw Object.assign(new Error(timeout?'通信がタイムアウトしました。':'なかまひろばへ接続できません。'),
        {kind:timeout?'timeout':'network',retryable:true});
    }
    if (!response.ok) {
      const detail=await response.json().catch(()=>({}));
      throw Object.assign(new Error(detail.error||'プレイ結果を受け付けられませんでした。'),
        {status:response.status,kind:response.status>=500?'server':'rejected',retryable:response.status>=500});
    }
    return response.json().catch(()=>{throw Object.assign(new Error('応答を読み取れませんでした。'),{kind:'server',retryable:true});});
  }

  async start() {
    if (!this.isLinked) return null;
    if (this.#state!=='ready') throw new Error('このプレイはすでに開始済みです。');
    this.#state='starting';
    try {
      const receipt=await this.#send('start',{});
      this.#link.ticket=receipt.token;
      this.#state='started';
      return receipt;
    } catch (error) {
      this.#state=error.status===410?'expired':'error';
      throw Object.assign(new Error(error.message+' なかまひろばから開き直してください。'),
        {kind:error.kind,status:error.status,retryable:false,cause:error});
    }
  }

  async complete(result) {
    if (!this.isLinked) return null;
    if (this.#state!=='started') throw new Error('完了結果を送信できる状態ではありません。');
    if (this.#submitted===undefined) this.#submitted=JSON.stringify(result);
    else if (this.#submitted!==JSON.stringify(result)) throw new Error('再送する場合は同じプレイ結果を使用してください。');
    this.#state='reporting';
    try {
      const receipt=await this.#send('complete',{...JSON.parse(this.#submitted),game_id:this.#link.id,game_version:this.#link.gameVersion});
      this.#state='finished';
      this.#link.ticket='';
      return receipt;
    } catch (error) {
      this.#state=error.status===410?'expired':error.retryable?'started':'error';
      throw error;
    }
  }
}
export default NakamaGame;
