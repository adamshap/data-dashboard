"""BLS industry indexes. Keep FRED/ALFRED IDs distinct from padded BLS IDs."""
INDUSTRIES = {
    "ppi_health": ("ASHC", "Selected health care industries"),
    "ppi_hospitals": ("622", "Hospitals"),
    "ppi_general_hospitals": ("622110", "General medical and surgical hospitals"),
    "ppi_physicians": ("621111", "Offices of physicians (except mental health)"),
    "ppi_nursing": ("623110", "Nursing care facilities"),
    "ppi_labs": ("6215", "Medical and diagnostic laboratories"),
    "ppi_home_health": ("6216", "Home health care services"),
    "ppi_air": ("481111", "Scheduled passenger air transportation"),
    "ppi_air_domestic": ("481111", "Domestic scheduled passenger air transportation"),
    "ppi_manufacturing": ("OMFG", "Manufacturing"),
    "ppi_trade": ("ATRADE", "Trade industries"),
    "ppi_transport": ("ATRNWR", "Transportation and warehousing"),
    "ppi_other_services": ("ASTDSV", "Other selected services excluding trade, transportation and warehousing"),
}
CODES = {key: "PCU"+code*2+("1" if key=="ppi_air_domestic" else "")
         for key,(code,_) in INDUSTRIES.items()}
BLS_CODES = {CODES[key]: "PCU"+code.ljust(6,"-")*2+("1" if key=="ppi_air_domestic" else "")
             for key,(code,_) in INDUSTRIES.items()}
ROWS = {code:key for key,code in CODES.items()}
