import React from "react";
import {ArrowDown, ArrowLeft, ArrowRight, ArrowUpRight, ChevronDown, Globe2, Pause, Play, Plus, RotateCcw} from "lucide-react";
import {PaperwallBrand} from "../app/paperwall-brand";
import {Headline} from "./headline";

const web = "https://beta.zhishangwall.cn/";
const packages = [
  {platform:"Windows", suffix:"windows-x64-setup.exe", spec:"x64 · 3.0 MB", icon:
    <path d="M1 4 10 2.75v8.5H1zm10.5-1.47L23 1v10.25H11.5zM1 12.75h9v8.5L1 20zm10.5 0H23V23l-11.5-1.54z"/>},
  {platform:"Android", suffix:"android-arm64.apk", spec:"ARM64 · 179.7 MB", icon:
    <path fillRule="evenodd" d="M5.35 3.73a.65.65 0 0 1 1.13-.65l2.08 3.59a12 12 0 0 1 6.88 0l2.08-3.59a.65.65 0 0 1 1.13.65L16.7 7.12C20.8 8.8 23.5 12.65 24 17.4H0C.5 12.65 3.2 8.8 7.3 7.12zM6.5 11.55a1.13 1.13 0 1 0 0 2.26 1.13 1.13 0 0 0 0-2.26zm11 0a1.13 1.13 0 1 0 0 2.26 1.13 1.13 0 0 0 0-2.26z"/>},
];
const guide = [
  ["怎样加入内测？",<>内测共 50 个账号。打开<a href={web}>网页版</a>或客户端，选择「创建账号」，填写昵称、邮箱，再输入两次相同的密码（至少 10 个字符）。邮箱只作账号名，不发验证邮件，也无法通过邮箱找回密码。请使用独立密码并妥善保存。名额满后，已有账号仍可登录。</>],
  ["我的设备适合哪个版本？",<>Windows 电脑可下载 x64 安装包（EXE，未签名）。Android 7.0 及以上的 ARM64 手机可下载 APK（调试签名，待真机验收）。如遇系统安全提示，或正在用 Mac、iPhone、iPad，请直接使用<a href={web}>网页版</a>。<a href="/downloads/SHA256SUMS.txt" download>下载 SHA-256 校验文件</a></>],
  ["换设备后，纸页还在吗？",<>网页版和两个内测客户端都用同一个内测账号。切换设备前，请先确认纸墙显示「已同步」。内容会随账号保存在云端，内测期间请避免填写敏感信息，并为重要内容另留备份。</>],
  ["怎样提交反馈？",<>在纸墙上打开「？」→「反馈」，写下操作步骤、预期和实际结果，点击「提交反馈」。提交后，服务所有者能看到昵称、邮箱、反馈类别和你填写的文字。请勿提交密码或私人内容。</>],
] as const;

export function Home(){
  return <>
    <main id="top">
      <section className="hero" aria-label="纸上paperwall">
        <header>
          <a className="brand" href="#top" aria-label="纸上paperwall 首页"><PaperwallBrand/></a>
          <nav aria-label="主导航">
            <a className="help" href="#guide">内测指南</a>
            <a className="web" href={web}>打开网页版 <ArrowUpRight size={18}/></a>
          </nav>
        </header>
        <div className="intro">
          <div className="release"><i/> 公开内测 <span/> Beta 0.2.3</div>
          <Headline/>
          <p>一面可以随手贴、自由摆放的纸墙。<br/>记下灵感，排好计划，在手机和电脑间同步。</p>
          <div className="downloads" id="download">
            {packages.map(({platform, spec, suffix, icon})=>
              <a key={platform} className="download" download href={"/downloads/paperwall-0.2.3-beta-"+suffix} aria-label={"下载 "+platform+" 内测版 "+spec}>
                <svg className="platform" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">{icon}</svg>
                <span>{platform}<small>{spec}</small></span><ArrowDown size={18}/>
              </a>)}
          </div>
          <a className="online" href={web}><Globe2 size={17}/>直接使用网页版<ArrowUpRight size={16}/></a>
        </div>
        <div className="gallery" aria-label="登录页交互纸雕">
          <div className="sky"><canvas aria-hidden="true"/></div>
          <div className="sculpture" role="img" aria-label="可以拖动旋转的多层纸雕"></div>
          <div className="controls" hidden>
            <button aria-label="上一件纸雕" id="prev"><ArrowLeft/></button>
            <div className="caption" aria-live="polite"><span>01</span><b>Helix</b></div>
            <button aria-label="下一件纸雕" id="next"><ArrowRight/></button>
            <button aria-label="重播展开动效" title="重播展开动效" id="replay"><RotateCcw/></button>
            <button aria-label="暂停动效" id="pause"><Pause/><Play/></button>
          </div>
        </div>
        <a className="more" href="#guide"><ChevronDown size={17}/>安装与使用说明</a>
      </section>
      <section id="guide" aria-labelledby="guide-title">
        <div><h2 id="guide-title">内测指南</h2>
          <a className="back" href="#download">返回下载 <ArrowUpRight size={16}/></a></div>
        <div>{guide.map(([title,answer])=><details key={title}><summary>{title}<Plus size={20}/></summary><p>{answer}</p></details>)}</div>
      </section>
    </main>
    <footer><span>© 2026 paperwall</span><a href="https://beian.miit.gov.cn/" rel="noreferrer" target="_blank">辽ICP备2026027770号-1</a><a href="/personal">个人版入口 <ArrowUpRight size={14}/></a></footer>
  </>;
}
