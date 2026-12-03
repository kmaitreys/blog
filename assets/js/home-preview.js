const homeSwitch = document.querySelector(".home-design-switch");
if (homeSwitch && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) {
    const feature = document.querySelector(".home-feature");
    const status = homeSwitch.querySelector("[role=status]");
    const designs = Object.entries({
        harmonograph: "Harmonograph",
        letterpress: "Letterpress",
        "night-sky": "Night sky",
    });
    let index = Math.max(0, designs.findIndex(([id]) => id === feature.dataset.design));
    homeSwitch.hidden = false;
    status.textContent = designs[index][1];
    homeSwitch.querySelector("button").addEventListener("click", () => {
        index = (index + 1) % designs.length;
        const [id, label] = designs[index];
        feature.dataset.design = id;
        status.textContent = label;
    });
}
