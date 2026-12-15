"""Exercise the complete calculator in a packaged Chart Genie, without sending scenarios."""
import argparse
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from check_chart_genie_requests import SITE, route_site


def check(browser, root, width, screenshots):
    context=browser.new_context(viewport={"width":width,"height":950},reduced_motion="reduce")
    context.add_init_script("localStorage.setItem('skipgc','t')")
    context.route("**/*goatcounter*",lambda route:route.abort())
    context.route("https://*.workers.dev/**",lambda route:route.abort())
    route_site(context,root)
    page=context.new_page()
    page.set_default_timeout(10000)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    page.goto(SITE+"chart-genie.html",wait_until="domcontentloaded")
    page.wait_for_function("typeof chart!=='undefined' && chart?.data?.datasets?.length && appliedCatalogs.length>=6")
    chart_before=page.evaluate("JSON.stringify([selected, chart.data.datasets.map(d=>d.data)])")
    command=page.locator("#chart-command")
    command.fill("okun calc")
    command.press("Enter")
    panel=page.locator("#okun-calibrator")
    expect(panel).to_be_visible()
    expect(page.locator("#chart")).to_be_hidden()
    gap=panel.locator("#ok-gap")
    coef=panel.locator("#ok-coefficient")
    us=panel.locator("#ok-ustar")
    growth=panel.locator("#ok-growth")
    snapshot=json.loads((root/"spending-data.json").read_bytes())
    gap_row=next(s for s in snapshot["series"] if s["id"]=="output_gap")
    gap_by_month=dict(zip(snapshot["dates"],gap_row["rates"]["reported"],strict=True))
    expect(coef).to_have_value("0.5")
    expect(us).to_have_text("—")
    if screenshots:
        panel.screenshot(path=screenshots/f"okun-start-{width}.png")
    posts=[]
    page.on("request",lambda req:posts.append(req.url) if req.method=="POST" else None)
    current=page.evaluate("new Date().getFullYear()*4+Math.floor(new Date().getMonth()/3)")
    start=panel.locator("#ok-start")
    base=int(start.input_value())
    expect(start.locator("option").first).to_have_attribute("value",str(current-8))
    for q in range(base,current-9,-1):
        start.select_option(str(q))
        reported=gap_by_month[f"{q//4}-{(q%4+1)*3:02d}"]
        expect(gap).to_have_value(f"{reported:.2f}" if reported is not None else "")
    gap.fill("-1.13")
    expect(panel.locator("#ok-reset-gap")).to_be_visible()
    panel.locator("#ok-reset-gap").click()
    expect(gap).to_have_value(f"{reported:.2f}")
    start.select_option(index=0)
    def quarter(q):return f"Q{q%4+1} {q//4}"
    expect(panel.locator("#ok-rows tr").first.locator("th")).to_have_text(quarter(current-7))
    observed=panel.locator("#ok-rows input[readonly]")
    assert observed.count()>=2*(base-current+8)
    if current==2026*4+3 and base==2026*4+2:
        expect(observed.nth(0)).to_have_value("0.14")
        expect(observed.nth(1)).to_have_value("4.13")
        expect(observed.nth(7)).to_have_value("—")
        expect(panel.locator("#ok-missing")).to_contain_text("Q4 2025")
    locked=observed.evaluate_all("els=>els.map(el=>el.value)")
    start.select_option(str(base))
    first=panel.locator("#ok-rows input:not([readonly])").first
    assert first.bounding_box()["height"]>=36
    def paste(text):
        first.evaluate("""(el,text)=>{
          const clipboardData=new DataTransfer();
          clipboardData.setData('text/plain',text);
          el.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
        }""",text)
    paste("GDP\tUR\n2.0%\t4.2%\n2\t4.2\n2\t4.2")
    expect(us).to_have_text("—")
    gap.fill("0")
    expect(us).to_have_text("—")
    panel.locator("#ok-long-u").fill("4.2")
    expect(us).to_have_text("—")
    panel.locator("#ok-long-g").fill("2")
    expect(us).to_have_text("—")
    expect(panel.locator("#ok-status")).to_contain_text("Enter GDP growth through "+quarter(base+12))
    paste("\n".join(["2\t4.2"]*12))
    expect(us).to_have_text("4.20%")
    expect(growth).to_have_text("2.00%")
    expect(panel.locator("#ok-status")).to_contain_text("0.00 pp")
    expect(panel.locator("#ok-check-title")).to_contain_text("Both gaps close")
    expect(panel.locator("#ok-gaps")).to_have_text("Output 0.00% · Unemployment 0.00 pp")
    last_ur=panel.locator("#ok-rows tr").last.locator("input").last
    last_ur.fill("")
    expect(panel.locator("#ok-check-title")).to_contain_text("Missing unemployment forecast")
    last_ur.fill("4.2")
    gap.fill("1.2")
    assert us.inner_text()!="4.20%"
    coef.fill("0")
    expect(growth).to_have_text("—")
    coef.fill("0.5")
    panel.locator("#ok-kind").select_option("unemployment")
    expect(gap).to_have_value("")
    panel.locator("#ok-kind").select_option("output")
    expect(gap).to_have_value(f"{gap_by_month[gap_row['through']]:.2f}")
    panel.locator("#ok-kind").select_option("unemployment")
    expect(gap).to_have_value("")
    gap.fill("0.3")
    expect(us).to_have_text("3.97%")
    expect(growth).to_have_text("1.69%")
    expect(panel.locator("#ok-check-title")).to_contain_text("Output gap remains open")
    paste("\n".join(["2\t4.7"]*12))
    expect(us).to_have_text("4.35%")
    expect(growth).to_have_text("2.21%")
    expect(last_ur).to_have_value("4.7")
    expect(panel.locator("#ok-check-title")).to_contain_text("Both gaps remain open")
    expect(panel.locator("#ok-gaps")).to_have_text("Output −0.92% · Unemployment +0.50 pp")
    panel.locator("#ok-long-g").fill("1.8")
    paste("2.5\t4.1\n2.2\t4.1\n1.8\t4.2\n1.7\t4.3\n2.1\t4.3\n2.0\t4.3\n"+"\n".join(["1.8\t4.2"]*6))
    expect(panel.locator("#ok-rows tr")).to_have_count(12)
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    trend=panel.locator("#ok-trend-rows tr")
    expect(trend).to_have_count(13)
    expect(trend.first.locator("th")).to_have_text(quarter(base))
    expect(trend.last.locator("th")).to_have_text(quarter(base+12))
    expect(trend.last.locator("td")).to_have_text(["4.20%","1.80%"])
    if screenshots:
        panel.screenshot(path=screenshots/f"okun-fit-{width}.png")
    start.select_option(index=0)
    expect(gap).to_have_value("")
    gap.fill("0.3")
    assert observed.evaluate_all("els=>els.map(el=>el.value)")==locked
    expect(first).to_have_value("2.5")
    expect(trend.last.locator("th")).to_have_text(quarter(base+12))
    panel.locator("#ok-trend summary").click()
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    assert panel.evaluate("p=>Array.from(p.querySelectorAll('td,th')).every(c=>c.scrollWidth<=c.clientWidth+1)")
    if screenshots:
        panel.screenshot(path=screenshots/f"okun-history-{width}.png")
    panel.locator("#ok-timing-label").click()
    panel.locator("#ok-half").fill("4")
    panel.locator("#ok-horizon").fill("8")
    panel.locator("#ok-horizon").blur()
    expect(trend.last.locator("th")).to_have_text(quarter(base+8))
    expect(panel.locator("#ok-check-title")).to_contain_text(quarter(base+8))
    panel.locator("#ok-half").fill("9")
    expect(us).to_have_text("—")
    panel.locator("#ok-half").fill("4")
    paste("2\t4\n2\t4")
    expect(panel.locator("#ok-rows tr")).to_have_count(base-current+8+8)
    expect(us).to_have_text("—")
    expect(panel.locator("#ok-check")).to_be_hidden()
    expect(panel.locator("#ok-status")).to_contain_text(quarter(base+8))
    assert observed.evaluate_all("els=>els.map(el=>el.value)")==locked
    panel.locator("#ok-unit").select_option("quarterly")
    if current==2026*4+3:expect(observed.first).to_have_value("0.04")
    first.fill("")
    expect(us).to_have_text("—")
    panel.locator("#ok-clear").click()
    expect(first).to_have_value("")
    assert observed.count()>=len(locked)
    panel.locator("#ok-add").click()
    expect(panel.locator("#ok-rows tr")).to_have_count(base-current+8+9)
    assert not posts,posts
    panel.locator("#ok-close").click()
    expect(page.locator("#chart")).to_be_visible()
    assert chart_before==page.evaluate("JSON.stringify([selected, chart.data.datasets.map(d=>d.data)])")
    assert not errors,errors
    context.close()
    print(width,"Okun inputs, fitted rates, paste, chart restoration and layout passed.",flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--site",type=Path,required=True)
    parser.add_argument("--channel",default="chrome")
    parser.add_argument("--screenshots",type=Path)
    args=parser.parse_args()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel=args.channel)
        for width in [1280,390,320]:
            check(browser,args.site.resolve(),width,args.screenshots)
        browser.close()
