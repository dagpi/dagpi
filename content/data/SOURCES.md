# Where the data comes from

Everything below was collected or written in December 2026.

| File | Entries | Source | License |
|---|---|---|---|
| fact.json | 411 | Numbers from the Wikidata Query Service, sentences generated from them. `source` is the item with the main number, `also` the item it is compared with. | Data CC0 1.0, wording ours |
| joke.json, roast.json, yomama.json, pickupline.json, 8ball.json, typeracer.json | 150, 119, 100, 100, 24, 200 | Written for Dagpi | Ours |
| captcha.json | 300 | Random strings, no look-alike characters, no vowels | Ours |
| flag.json | 244 | Wikidata, with hand corrections (see below) | Data CC0 1.0 |
| assets/flags | 244 | Wikimedia Commons, listed at the end | Public domain or CC0 1.0 |
| wtp.json | 73 | Sizes from Wikidata, habits written for Dagpi, `ascii` drawn from the silhouette | Data CC0 1.0 |
| assets/wtp | 146 | PhyloPic, listed below | CC0 1.0 or Public Domain Mark 1.0 |

## Facts

Numbers are the best-ranked Wikidata values. About a dozen were wrong or out of date and were corrected by hand; their `source` is the Wikipedia article with the better number. A few sentences also use an assumption that they state themselves (a walking pace of 5 km/h, an 18 cm stair) or plain physics (free fall without air). Populations and network lengths change; run the queries again before relying on them.

## Flags

Left out because their license asks for credit: Oman, Guadeloupe, Saint Barthélemy. French Guiana, Western Sahara and a few other codes are missing too.

`region` and `subregion` follow the UN M49 scheme. These values were checked or set by hand: land borders where Wikidata also lists sea borders, landlocked countries, current currencies, calling codes, some capitals, official names, adjectives for people, and the areas of Ascension, Bosnia and Herzegovina, Tristan da Cunha and Yemen. An empty `capital` or `ccn3` means there is none. Where Wikidata has no official name in a language, the short name is repeated in `official`.

## Animal silhouettes

`height` is in centimeters and `weight` in kilograms. `measure` says whether `height` is a standing height or a body length, because Wikidata has only the length of many animals. Several values given for one animal are reduced to their median. Animals without both numbers on Wikidata were left out, and so were a few with implausible numbers. Brachiosaurus, Giganotosaurus, mute swan, Paraceratherium and Pteranodon carry corrected values from Wikipedia.

To rebuild: `node build/wtp.mjs [cache folder]`.

| Animal | Artist | License | Image |
|---|---|---|---|
| Allosaurus | Tasman Dixon | CC0 1.0 | https://www.phylopic.org/images/b8dfc9c4-26ca-4e25-b7b6-8bc483bd9be0 |
| American mastodon | Steven Traver | CC0 1.0 | https://www.phylopic.org/images/447b96ce-9df1-44bc-9076-357bb01b7db9 |
| Anchiceratops | Mariana Ruiz Villarreal (modified by T. Michael Keesey) | Public Domain Mark 1.0 | https://www.phylopic.org/images/b983c1da-a884-416b-bea1-11d55181b912 |
| Ankylosaurus | not named | CC0 1.0 | https://www.phylopic.org/images/8a8a2525-e97d-4505-8085-7958f8d36137 |
| Apatosaurus | Jagged Fang Designs | CC0 1.0 | https://www.phylopic.org/images/845f10ca-0c90-4f65-b277-c7ae6faae1f7 |
| Atlantic puffin | Ferran Sayol | CC0 1.0 | https://www.phylopic.org/images/18ff6244-3ec9-4750-a29a-aaad7e2f14ad |
| Axolotl | Chuanixn Yu | CC0 1.0 | https://www.phylopic.org/images/99c89d19-488d-496a-9fb9-cf4f76da7297 |
| Bear dog | Rom-diz | Public Domain Mark 1.0 | https://www.phylopic.org/images/33ada84e-026c-4af8-9de3-01eade53d730 |
| Brachiosaurus | Amy Beauvois | CC0 1.0 | https://www.phylopic.org/images/2003b4f6-7b8d-4c98-9797-1aca028dc2ac |
| Carnotaurus | thetruespinofanboi | CC0 1.0 | https://www.phylopic.org/images/07ac345a-7b69-4f99-a3fd-84b4d08fcd80 |
| Cave bear | Tracy A. Heath | CC0 1.0 | https://www.phylopic.org/images/da8a59b3-d3ec-4ed6-9dbc-5c48532115bf |
| Ceratosaurus | Tasman Dixon | CC0 1.0 | https://www.phylopic.org/images/4d7d38eb-0973-4bac-b7c7-99e63c40fe82 |
| Chalicotherium | Steven Traver | CC0 1.0 | https://www.phylopic.org/images/33a00ce3-1fae-450d-b65f-7084a62dfecc |
| Chinook salmon | Xavier Giroux-Bougard | Public Domain Mark 1.0 | https://www.phylopic.org/images/9150be88-6910-4374-aa54-a7f8f3d79fb6 |
| Columbian mammoth | U.S. National Park Service (vectorized by William Gearty) | Public Domain Mark 1.0 | https://www.phylopic.org/images/3866663c-e4ac-426f-b1cc-0f73955d0ed6 |
| Common lizard | Audrey Ely | CC0 1.0 | https://www.phylopic.org/images/b471c37e-8e9e-4ef2-a486-1fdee807b85a |
| Common raven | Ferran Sayol | CC0 1.0 | https://www.phylopic.org/images/d5ff5181-ce9a-4b3e-93a9-12d90cc91d73 |
| Corythosaurus | Craig Dylke | CC0 1.0 | https://www.phylopic.org/images/9f34bd6e-160b-4efc-91fd-d269441dd544 |
| Daeodon | Steven Traver | CC0 1.0 | https://www.phylopic.org/images/f9d16638-b5d8-4321-a0af-0cd67e4740be |
| Deinocheirus | T. Michael Keesey | CC0 1.0 | https://www.phylopic.org/images/79676d45-ee23-469a-be96-2d79acfe6dcb |
| Desmatosuchus | Steven Traver | CC0 1.0 | https://www.phylopic.org/images/77736ac8-c667-4649-b2a9-fa9e701cdafb |
| Dilophosaurus | Tasman Dixon | CC0 1.0 | https://www.phylopic.org/images/a850f783-f3ae-4bd7-abe2-649c890367d1 |
| Diprotodon | Steven Traver | CC0 1.0 | https://www.phylopic.org/images/0dd852df-bb80-456f-ab3f-d8bf011ca2a1 |
| Dire wolf | Margot Michaud | CC0 1.0 | https://www.phylopic.org/images/d913b75d-3055-48e2-b597-78cfbceac165 |
| Dodo | Steven Traver | CC0 1.0 | https://www.phylopic.org/images/01bbffec-312c-493a-bcd3-e9361ed3435d |
| Doedicurus | Robert Bruce Horsfall (vectorized by William Gearty) | Public Domain Mark 1.0 | https://www.phylopic.org/images/c65573fb-2659-46b9-b7a0-065232a2a08b |
| Elasmotherium | not named | CC0 1.0 | https://www.phylopic.org/images/c6c2bf30-95d4-4593-bb72-627bbc9fe319 |
| Elephant bird | Ferran Sayol | CC0 1.0 | https://www.phylopic.org/images/fe387db8-6863-4898-be7c-4a6c001e186f |
| Embolotherium | Steven Traver | CC0 1.0 | https://www.phylopic.org/images/a4a9d430-3e2e-4227-8b20-615b7d260822 |
| Ethiopian wolf | Margot Michaud | CC0 1.0 | https://www.phylopic.org/images/96adba97-2fad-4d87-89f3-63ec358dd038 |
| German wasp | Margot Michaud | CC0 1.0 | https://www.phylopic.org/images/4f616714-d7c9-41fa-963e-bac8c1932623 |
| Giant moa | Steven Traver | CC0 1.0 | https://www.phylopic.org/images/e7657f52-5d6f-4746-a9f4-b3d1ede2251a |
| Giant squid | not named | CC0 1.0 | https://www.phylopic.org/images/f9cdcc12-a5a3-49df-865c-c33d118552a9 |
| Giganotosaurus | Tasman Dixon | CC0 1.0 | https://www.phylopic.org/images/cf75413c-6985-400e-9389-81d7007e5d91 |
| Gigantopithecus | not named | CC0 1.0 | https://www.phylopic.org/images/220f788b-b758-4b7b-88a1-62a27dd29042 |
| Glyptodon | Celeste Luna | CC0 1.0 | https://www.phylopic.org/images/936735ed-c08a-4315-b291-1a19ca4e4ffd |
| Great auk | John James Audubon (Modified) | Public Domain Mark 1.0 | https://www.phylopic.org/images/1eb2195d-8035-4d59-bfe2-ee7af9ca0132 |
| Great barracuda | not named | Public Domain Mark 1.0 | https://www.phylopic.org/images/b89902e1-4130-442a-9d70-a7bd34d1e658 |
| Hyaenodon | Margot Michaud | CC0 1.0 | https://www.phylopic.org/images/1e691125-3591-47c3-a1c0-30030e4adb38 |
| Komodo dragon | Steven Traver | CC0 1.0 | https://www.phylopic.org/images/ce6a78bc-3ef1-4d60-ab40-113eb84c7802 |
| Kronosaurus | Dann Pigdon | CC0 1.0 | https://www.phylopic.org/images/cc9e2603-b8f9-414c-a09b-8b8ae3da6343 |
| Liopleurodon | not named | CC0 1.0 | https://www.phylopic.org/images/52d69849-6f8c-40dc-8cfb-7f28e1506911 |
| Marsupial lion | Steven Traver | CC0 1.0 | https://www.phylopic.org/images/21dde05e-dcb4-416c-bb2a-0faec8bf4d9c |
| Moeritherium | T. Michael Keesey | CC0 1.0 | https://www.phylopic.org/images/8d681007-62df-4003-985b-3b112dc03872 |
| Mute swan | An Ignorant Atheist | CC0 1.0 | https://www.phylopic.org/images/05cd7d8c-6b2c-4b97-b7b8-053559019eeb |
| Pachyrhinosaurus | Amy Beauvois | CC0 1.0 | https://www.phylopic.org/images/da8f7c54-89aa-4c97-87eb-e6ea778ebd6e |
| Paraceratherium | Steven Traver | CC0 1.0 | https://www.phylopic.org/images/12fc9c0f-3b9e-4cc1-a184-df6abfbbe3e9 |
| Parasaurolophus | Richard Rich | CC0 1.0 | https://www.phylopic.org/images/ef954cac-604a-4e1f-9b8d-bd92bf3cc3f6 |
| Pteranodon | Scott Hartman | CC0 1.0 | https://www.phylopic.org/images/0433aae5-9d7b-4a19-9de3-767c38ed9412 |
| Sarcosuchus | Jagged Fang Designs | CC0 1.0 | https://www.phylopic.org/images/973a3596-cbea-4387-bb3c-de1de641a573 |
| Scimitar-toothed cat | Margot Michaud | CC0 1.0 | https://www.phylopic.org/images/991ea832-6bc0-4ae4-b6a4-10759bc22ffe |
| Scutosaurus | Chris Jennings (vectorized by A. Verrière) | CC0 1.0 | https://www.phylopic.org/images/c5a448bf-0119-4735-8366-c237d855a1a0 |
| Sea otter | Margot Michaud | CC0 1.0 | https://www.phylopic.org/images/d3a78afb-1b9e-45e0-b6f4-144d79f399f0 |
| Secodontosaurus | not named | CC0 1.0 | https://www.phylopic.org/images/76f62786-a7bc-4473-8f5d-dc39b51912be |
| Segnosaurus | FunkMonk | CC0 1.0 | https://www.phylopic.org/images/0f195f49-b914-4e91-a2c8-709de3a9b996 |
| Shasta ground sloth | FunkMonk | CC0 1.0 | https://www.phylopic.org/images/6d0c872b-1d01-4d4d-a4ba-3448aebfadcf |
| Short-faced bear | Margot Michaud | CC0 1.0 | https://www.phylopic.org/images/30782d52-5978-4be4-9367-3493538cca0d |
| Short-faced giant kangaroo | not named | CC0 1.0 | https://www.phylopic.org/images/32c52ba0-49c1-4a14-b758-954f68e00edc |
| Smilodon | Margot Michaud | CC0 1.0 | https://www.phylopic.org/images/4fd1c790-178d-4f00-a558-542e974ae6af |
| Spinosaurus | Tasman Dixon | CC0 1.0 | https://www.phylopic.org/images/0dd7eaf6-1caf-4579-9f42-340fa9f34c48 |
| Stegosaurus | not named | CC0 1.0 | https://www.phylopic.org/images/429d71d8-2940-449b-838b-a5b7f1733eba |
| Stoat | Margot Michaud | CC0 1.0 | https://www.phylopic.org/images/001f56ab-8383-4dfb-9673-67872280449e |
| Straight-tusked elephant | Steven Traver | CC0 1.0 | https://www.phylopic.org/images/e6beff81-167d-4882-b86f-24ef9a405835 |
| Struthiomimus | Craig Dylke | CC0 1.0 | https://www.phylopic.org/images/72d740f3-17f2-460f-b04b-fa9bb6b3e00f |
| Thylacine | not named | Public Domain Mark 1.0 | https://www.phylopic.org/images/47f44ce1-7847-4f52-a8fd-c27506f39d20 |
| Tokay gecko | Birgit Szabo | CC0 1.0 | https://www.phylopic.org/images/264fa655-afd7-451c-8f27-e0a9557376e6 |
| Triceratops | Jagged Fang Designs | CC0 1.0 | https://www.phylopic.org/images/0388ee19-b40e-46fd-92f5-8ef6b9075590 |
| Tundra swan | Andy Wilson | CC0 1.0 | https://www.phylopic.org/images/b0420177-022d-4386-8bac-ba23fbdad6c6 |
| Tyrannosaurus rex | Manuel Brea Lueiro | CC0 1.0 | https://www.phylopic.org/images/6a38b924-85c4-46b6-a04a-0e53f2f4d77f |
| Velociraptor | not named | CC0 1.0 | https://www.phylopic.org/images/fc9271c1-c59d-41bf-941e-9c5a084169c7 |
| Whale shark | Christoph Schomburg | CC0 1.0 | https://www.phylopic.org/images/07a435aa-0db6-4054-8854-2db3010c8162 |
| Woolly mammoth | Amy Beauvois | CC0 1.0 | https://www.phylopic.org/images/6f0acd79-1f7d-402f-8679-dc3036b1a504 |
| Woolly rhinoceros | Steven Traver | CC0 1.0 | https://www.phylopic.org/images/e6d3526b-9ce9-4144-96e0-b2587b4c6a74 |

## Flag files

| Flag | File on Wikimedia Commons | License |
|---|---|---|
| Albania | [Flag of Albania.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Albania.svg) | Public domain |
| Algeria | [Flag of Algeria.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Algeria.svg) | Public domain |
| American Samoa | [Flag of American Samoa.svg](https://commons.wikimedia.org/wiki/File:Flag_of_American_Samoa.svg) | Public domain |
| Andorra | [Flag of Andorra.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Andorra.svg) | Public domain |
| Angola | [Flag of Angola.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Angola.svg) | Public domain |
| Anguilla | [Flag of Anguilla.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Anguilla.svg) | Public domain |
| Antigua and Barbuda | [Flag of Antigua and Barbuda.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Antigua_and_Barbuda.svg) | Public domain |
| Argentina | [Flag of Argentina.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Argentina.svg) | Public domain |
| Armenia | [Flag of Armenia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Armenia.svg) | Public domain |
| Aruba | [Flag of Aruba.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Aruba.svg) | Public domain |
| Ascension Island | [Flag of Ascension Island.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Ascension_Island.svg) | Public domain |
| Australia | [Flag of Australia (converted).svg](https://commons.wikimedia.org/wiki/File:Flag_of_Australia_%28converted%29.svg) | Public domain |
| Austria | [Flag of Austria.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Austria.svg) | Public domain |
| Azerbaijan | [Flag of Azerbaijan.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Azerbaijan.svg) | Public domain |
| Bahrain | [Flag of Bahrain.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Bahrain.svg) | Public domain |
| Bangladesh | [Flag of Bangladesh.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Bangladesh.svg) | Public domain |
| Barbados | [Flag of Barbados.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Barbados.svg) | Public domain |
| Belarus | [Flag of Belarus.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Belarus.svg) | Public domain |
| Belgium | [Flag of Belgium.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Belgium.svg) | Public domain |
| Belize | [Flag of Belize.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Belize.svg) | Public domain |
| Benin | [Flag of Benin.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Benin.svg) | Public domain |
| Bermuda | [Flag of Bermuda.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Bermuda.svg) | Public domain |
| Bhutan | [Flag of Bhutan.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Bhutan.svg) | Public domain |
| Bolivia | [Flag of Bolivia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Bolivia.svg) | Public domain |
| Bosnia and Herzegovina | [Flag of Bosnia and Herzegovina.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Bosnia_and_Herzegovina.svg) | Public domain |
| Botswana | [Flag of Botswana.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Botswana.svg) | Public domain |
| Bouvet Island | [Flag of Norway.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Norway.svg) | Public domain |
| Brazil | [Flag of Brazil.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Brazil.svg) | Public domain |
| British Indian Ocean Territory | [Flag of the Commissioner of the British Indian Ocean Territory.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Commissioner_of_the_British_Indian_Ocean_Territory.svg) | CC0 1.0 |
| British Virgin Islands | [Flag of the British Virgin Islands.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_British_Virgin_Islands.svg) | Public domain |
| Brunei | [Flag of Brunei.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Brunei.svg) | Public domain |
| Bulgaria | [Flag of Bulgaria.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Bulgaria.svg) | Public domain |
| Burkina Faso | [Flag of Burkina Faso.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Burkina_Faso.svg) | Public domain |
| Burundi | [Flag of Burundi.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Burundi.svg) | Public domain |
| Cambodia | [Flag of Cambodia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Cambodia.svg) | Public domain |
| Cameroon | [Flag of Cameroon.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Cameroon.svg) | Public domain |
| Canada | [Flag of Canada (Pantone).svg](https://commons.wikimedia.org/wiki/File:Flag_of_Canada_%28Pantone%29.svg) | Public domain |
| Cape Verde | [Flag of Cape Verde (10-17).svg](https://commons.wikimedia.org/wiki/File:Flag_of_Cape_Verde_%2810-17%29.svg) | Public domain |
| Cayman Islands | [Flag of the Cayman Islands.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Cayman_Islands.svg) | Public domain |
| Central African Republic | [Flag of the Central African Republic.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Central_African_Republic.svg) | Public domain |
| Chad | [Flag of Chad.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Chad.svg) | Public domain |
| Chile | [Flag of Chile.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Chile.svg) | Public domain |
| China | [Flag of the People's Republic of China.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_People's_Republic_of_China.svg) | Public domain |
| Christmas Island | [Flag of Christmas Island.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Christmas_Island.svg) | Public domain |
| Cocos (Keeling) Islands | [Flag of Australia (converted).svg](https://commons.wikimedia.org/wiki/File:Flag_of_Australia_%28converted%29.svg) | Public domain |
| Colombia | [Flag of Colombia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Colombia.svg) | Public domain |
| Comoros | [Flag of the Comoros.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Comoros.svg) | Public domain |
| Cook Islands | [Flag of the Cook Islands.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Cook_Islands.svg) | Public domain |
| Costa Rica | [Flag of Costa Rica.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Costa_Rica.svg) | Public domain |
| Croatia | [Flag of Croatia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Croatia.svg) | Public domain |
| Cuba | [Flag of Cuba.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Cuba.svg) | Public domain |
| Curaçao | [Flag of Curaçao.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Cura%C3%A7ao.svg) | Public domain |
| Cyprus | [Flag of Cyprus.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Cyprus.svg) | Public domain |
| Czech Republic | [Flag of the Czech Republic.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Czech_Republic.svg) | Public domain |
| Democratic Republic of the Congo | [Flag of the Democratic Republic of the Congo.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Democratic_Republic_of_the_Congo.svg) | Public domain |
| Denmark | [Flag of Denmark.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Denmark.svg) | Public domain |
| Diego Garcia | [Flag of the British Indian Ocean Territory 2025.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_British_Indian_Ocean_Territory_2025.svg) | Public domain |
| Djibouti | [Flag of Djibouti.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Djibouti.svg) | Public domain |
| Dominica | [Flag of Dominica.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Dominica.svg) | Public domain |
| Dominican Republic | [Flag of the Dominican Republic.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Dominican_Republic.svg) | Public domain |
| Ecuador | [Flag of Ecuador.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Ecuador.svg) | Public domain |
| Egypt | [Flag of Egypt.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Egypt.svg) | Public domain |
| El Salvador | [Flag of El Salvador.svg](https://commons.wikimedia.org/wiki/File:Flag_of_El_Salvador.svg) | Public domain |
| Equatorial Guinea | [Flag of Equatorial Guinea.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Equatorial_Guinea.svg) | Public domain |
| Eritrea | [Flag of Eritrea.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Eritrea.svg) | Public domain |
| Estonia | [Flag of Estonia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Estonia.svg) | Public domain |
| Eswatini | [Flag of Eswatini.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Eswatini.svg) | Public domain |
| Ethiopia | [Flag of Ethiopia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Ethiopia.svg) | Public domain |
| Falkland Islands | [Flag of the Falkland Islands.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Falkland_Islands.svg) | Public domain |
| Faroe Islands | [Flag of the Faroe Islands.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Faroe_Islands.svg) | Public domain |
| Federated States of Micronesia | [Flag of the Federated States of Micronesia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Federated_States_of_Micronesia.svg) | Public domain |
| Fiji | [Flag of Fiji.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Fiji.svg) | Public domain |
| Finland | [Flag of Finland.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Finland.svg) | Public domain |
| France | [Flag of France.svg](https://commons.wikimedia.org/wiki/File:Flag_of_France.svg) | Public domain |
| French Polynesia | [Flag of French Polynesia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_French_Polynesia.svg) | CC0 1.0 |
| French Southern and Antarctic Lands | [Flag of the French Southern and Antarctic Lands.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_French_Southern_and_Antarctic_Lands.svg) | Public domain |
| Gabon | [Flag of Gabon.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Gabon.svg) | Public domain |
| Georgia | [Flag of Georgia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Georgia.svg) | Public domain |
| Germany | [Flag of Germany.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Germany.svg) | Public domain |
| Ghana | [Flag of Ghana.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Ghana.svg) | Public domain |
| Gibraltar | [Flag of Gibraltar.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Gibraltar.svg) | Public domain |
| Greece | [Flag of Greece.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Greece.svg) | Public domain |
| Greenland | [Flag of Greenland.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Greenland.svg) | Public domain |
| Grenada | [Flag of Grenada.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Grenada.svg) | Public domain |
| Guam | [Flag of Guam.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Guam.svg) | Public domain |
| Guatemala | [Flag of Guatemala.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Guatemala.svg) | Public domain |
| Guernsey | [Flag of Guernsey.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Guernsey.svg) | CC0 1.0 |
| Guinea | [Flag of Guinea.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Guinea.svg) | Public domain |
| Guinea-Bissau | [Flag of Guinea-Bissau.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Guinea-Bissau.svg) | Public domain |
| Guyana | [Flag of Guyana.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Guyana.svg) | Public domain |
| Haiti | [Flag of Haiti.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Haiti.svg) | Public domain |
| Heard Island and McDonald Islands | [Flag of Australia (converted).svg](https://commons.wikimedia.org/wiki/File:Flag_of_Australia_%28converted%29.svg) | Public domain |
| Honduras | [Flag of Honduras (1949–2022, 2026–present).svg](https://commons.wikimedia.org/wiki/File:Flag_of_Honduras_%281949%E2%80%932022,_2026%E2%80%93present%29.svg) | Public domain |
| Hong Kong | [Flag of Hong Kong.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Hong_Kong.svg) | Public domain |
| Hungary | [Flag of Hungary.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Hungary.svg) | Public domain |
| Iceland | [Flag of Iceland.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Iceland.svg) | Public domain |
| India | [Flag of India.svg](https://commons.wikimedia.org/wiki/File:Flag_of_India.svg) | Public domain |
| Indonesia | [Flag of Indonesia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Indonesia.svg) | Public domain |
| Iran | [Flag of Iran.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Iran.svg) | Public domain |
| Iraq | [Flag of Iraq.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Iraq.svg) | Public domain |
| Ireland | [Flag of Ireland.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Ireland.svg) | Public domain |
| Isle of Man | [Flag of the Isle of Man.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Isle_of_Man.svg) | CC0 1.0 |
| Israel | [Flag of Israel.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Israel.svg) | Public domain |
| Italy | [Flag of Italy.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Italy.svg) | Public domain |
| Ivory Coast | [Flag of Côte d'Ivoire.svg](https://commons.wikimedia.org/wiki/File:Flag_of_C%C3%B4te_d'Ivoire.svg) | Public domain |
| Jamaica | [Flag of Jamaica.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Jamaica.svg) | Public domain |
| Japan | [Flag of Japan.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Japan.svg) | Public domain |
| Jersey | [Flag of Jersey.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Jersey.svg) | Public domain |
| Jordan | [Flag of Jordan.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Jordan.svg) | Public domain |
| Kazakhstan | [Flag of Kazakhstan.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Kazakhstan.svg) | Public domain |
| Kenya | [Flag of Kenya.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Kenya.svg) | Public domain |
| Kiribati | [Flag of Kiribati.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Kiribati.svg) | Public domain |
| Kosovo | [Flag of Kosovo.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Kosovo.svg) | Public domain |
| Kuwait | [Flag of Kuwait.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Kuwait.svg) | Public domain |
| Kyrgyzstan | [Flag of Kyrgyzstan.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Kyrgyzstan.svg) | Public domain |
| Laos | [Flag of Laos.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Laos.svg) | Public domain |
| Latvia | [Flag of Latvia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Latvia.svg) | Public domain |
| Lebanon | [Flag of Lebanon.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Lebanon.svg) | Public domain |
| Lesotho | [Flag of Lesotho.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Lesotho.svg) | Public domain |
| Liberia | [Flag of Liberia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Liberia.svg) | Public domain |
| Libya | [Flag of Libya.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Libya.svg) | Public domain |
| Liechtenstein | [Flag of Liechtenstein.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Liechtenstein.svg) | Public domain |
| Lithuania | [Flag of Lithuania.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Lithuania.svg) | Public domain |
| Luxembourg | [Flag of Luxembourg.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Luxembourg.svg) | Public domain |
| Macau | [Flag of Macau.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Macau.svg) | Public domain |
| Madagascar | [Flag of Madagascar.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Madagascar.svg) | Public domain |
| Malawi | [Flag of Malawi.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Malawi.svg) | Public domain |
| Malaysia | [Flag of Malaysia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Malaysia.svg) | Public domain |
| Maldives | [Flag of Maldives.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Maldives.svg) | Public domain |
| Mali | [Flag of Mali.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Mali.svg) | Public domain |
| Malta | [Flag of Malta.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Malta.svg) | Public domain |
| Marshall Islands | [Flag of the Marshall Islands.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Marshall_Islands.svg) | Public domain |
| Martinique | [Flag-of-Martinique.svg](https://commons.wikimedia.org/wiki/File:Flag-of-Martinique.svg) | Public domain |
| Mauritania | [Flag of Mauritania.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Mauritania.svg) | Public domain |
| Mauritius | [Flag of Mauritius.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Mauritius.svg) | Public domain |
| Mayotte | [Flag of Mayotte (Local).svg](https://commons.wikimedia.org/wiki/File:Flag_of_Mayotte_%28Local%29.svg) | CC0 1.0 |
| Mexico | [Flag of Mexico.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Mexico.svg) | Public domain |
| Moldova | [Flag of Moldova.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Moldova.svg) | Public domain |
| Monaco | [Flag of Monaco.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Monaco.svg) | Public domain |
| Mongolia | [Flag of Mongolia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Mongolia.svg) | Public domain |
| Montenegro | [Flag of Montenegro.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Montenegro.svg) | Public domain |
| Montserrat | [Flag of Montserrat.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Montserrat.svg) | Public domain |
| Morocco | [Flag of Morocco.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Morocco.svg) | Public domain |
| Mozambique | [Flag of Mozambique.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Mozambique.svg) | Public domain |
| Myanmar | [Flag of Myanmar.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Myanmar.svg) | Public domain |
| Namibia | [Flag of Namibia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Namibia.svg) | Public domain |
| Nauru | [Flag of Nauru.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Nauru.svg) | Public domain |
| Nepal | [Flag of Nepal.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Nepal.svg) | Public domain |
| Netherlands | [Flag of the Netherlands.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Netherlands.svg) | Public domain |
| New Caledonia | [Flag of FLNKS.svg](https://commons.wikimedia.org/wiki/File:Flag_of_FLNKS.svg) | Public domain |
| New Zealand | [Flag of New Zealand.svg](https://commons.wikimedia.org/wiki/File:Flag_of_New_Zealand.svg) | Public domain |
| Nicaragua | [Flag of Nicaragua.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Nicaragua.svg) | Public domain |
| Niger | [Flag of Niger.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Niger.svg) | Public domain |
| Nigeria | [Flag of Nigeria.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Nigeria.svg) | Public domain |
| Niue | [Flag of Niue.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Niue.svg) | Public domain |
| Norfolk Island | [Flag of Norfolk Island.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Norfolk_Island.svg) | CC0 1.0 |
| North Korea | [Flag of North Korea (Naenara Oct 2026).svg](https://commons.wikimedia.org/wiki/File:Flag_of_North_Korea_%28Naenara_Oct_2026%29.svg) | Public domain |
| North Macedonia | [Flag of North Macedonia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_North_Macedonia.svg) | Public domain |
| Northern Mariana Islands | [Flag of the Northern Mariana Islands.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Northern_Mariana_Islands.svg) | Public domain |
| Norway | [Flag of Norway.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Norway.svg) | Public domain |
| Pakistan | [Flag of Pakistan.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Pakistan.svg) | Public domain |
| Palau | [Flag of Palau.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Palau.svg) | Public domain |
| Palestine | [Flag of Palestine.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Palestine.svg) | Public domain |
| Panama | [Flag of Panama.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Panama.svg) | Public domain |
| Papua New Guinea | [Flag of Papua New Guinea.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Papua_New_Guinea.svg) | Public domain |
| Paraguay | [Flag of Paraguay.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Paraguay.svg) | Public domain |
| Peru | [Flag of Peru.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Peru.svg) | Public domain |
| Philippines | [Flag of the Philippines.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Philippines.svg) | Public domain |
| Pitcairn Islands | [Flag of the Pitcairn Islands.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Pitcairn_Islands.svg) | Public domain |
| Poland | [Flag of Poland.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Poland.svg) | Public domain |
| Portugal | [Flag of Portugal (official).svg](https://commons.wikimedia.org/wiki/File:Flag_of_Portugal_%28official%29.svg) | Public domain |
| Puerto Rico | [Flag of Puerto Rico.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Puerto_Rico.svg) | Public domain |
| Qatar | [Flag of Qatar.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Qatar.svg) | Public domain |
| Republic of the Congo | [Flag of the Republic of the Congo.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Republic_of_the_Congo.svg) | Public domain |
| Romania | [Flag of Romania.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Romania.svg) | Public domain |
| Russia | [Flag of Russia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Russia.svg) | Public domain |
| Rwanda | [Flag of Rwanda.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Rwanda.svg) | Public domain |
| Saint Helena, Ascension and Tristan da Cunha | [Flag of the United Kingdom (1-2).svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_United_Kingdom_%281-2%29.svg) | Public domain |
| Saint Kitts and Nevis | [Flag of Saint Kitts and Nevis.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Saint_Kitts_and_Nevis.svg) | Public domain |
| Saint Lucia | [Flag of Saint Lucia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Saint_Lucia.svg) | Public domain |
| Saint Pierre and Miquelon | [Flag of Saint-Pierre and Miquelon.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Saint-Pierre_and_Miquelon.svg) | Public domain |
| Saint Vincent and the Grenadines | [Flag of Saint Vincent and the Grenadines.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Saint_Vincent_and_the_Grenadines.svg) | Public domain |
| Samoa | [Flag of Samoa.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Samoa.svg) | Public domain |
| San Marino | [Flag of San Marino.svg](https://commons.wikimedia.org/wiki/File:Flag_of_San_Marino.svg) | Public domain |
| Sark | [Flag of Sark.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Sark.svg) | Public domain |
| Saudi Arabia | [Flag of Saudi Arabia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Saudi_Arabia.svg) | Public domain |
| Senegal | [Flag of Senegal.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Senegal.svg) | Public domain |
| Serbia | [Flag of Serbia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Serbia.svg) | Public domain |
| Seychelles | [Flag of Seychelles.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Seychelles.svg) | Public domain |
| Sierra Leone | [Flag of Sierra Leone.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Sierra_Leone.svg) | Public domain |
| Singapore | [Flag of Singapore.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Singapore.svg) | Public domain |
| Sint Maarten | [Flag of Sint Maarten.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Sint_Maarten.svg) | Public domain |
| Slovakia | [Flag of Slovakia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Slovakia.svg) | Public domain |
| Slovenia | [Flag of Slovenia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Slovenia.svg) | Public domain |
| Solomon Islands | [Flag of the Solomon Islands.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Solomon_Islands.svg) | Public domain |
| Somalia | [Flag of Somalia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Somalia.svg) | Public domain |
| South Africa | [Flag of South Africa.svg](https://commons.wikimedia.org/wiki/File:Flag_of_South_Africa.svg) | Public domain |
| South Georgia and the South Sandwich Islands | [Flag of South Georgia and the South Sandwich Islands.svg](https://commons.wikimedia.org/wiki/File:Flag_of_South_Georgia_and_the_South_Sandwich_Islands.svg) | CC0 1.0 |
| South Korea | [Flag of South Korea.svg](https://commons.wikimedia.org/wiki/File:Flag_of_South_Korea.svg) | Public domain |
| South Sudan | [Flag of South Sudan.svg](https://commons.wikimedia.org/wiki/File:Flag_of_South_Sudan.svg) | Public domain |
| Spain | [Flag of Spain.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Spain.svg) | Public domain |
| Sri Lanka | [Flag of Sri Lanka.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Sri_Lanka.svg) | Public domain |
| Sudan | [Flag of Sudan.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Sudan.svg) | Public domain |
| Suriname | [Flag of Suriname.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Suriname.svg) | Public domain |
| Svalbard and Jan Mayen | [Flag of Norway.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Norway.svg) | Public domain |
| Sweden | [Flag of Sweden.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Sweden.svg) | Public domain |
| Switzerland | [Flag of Switzerland.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Switzerland.svg) | Public domain |
| Syria | [Flag of Syria (2025-).svg](https://commons.wikimedia.org/wiki/File:Flag_of_Syria_%282025-%29.svg) | Public domain |
| São Tomé and Príncipe | [Flag of São Tomé and Príncipe.svg](https://commons.wikimedia.org/wiki/File:Flag_of_S%C3%A3o_Tom%C3%A9_and_Pr%C3%ADncipe.svg) | Public domain |
| Taiwan | [Flag of the Republic of China.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Republic_of_China.svg) | Public domain |
| Tajikistan | [Flag of Tajikistan.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Tajikistan.svg) | Public domain |
| Tanzania | [Flag of Tanzania.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Tanzania.svg) | Public domain |
| Thailand | [Flag of Thailand.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Thailand.svg) | Public domain |
| The Bahamas | [Flag of the Bahamas.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Bahamas.svg) | Public domain |
| The Gambia | [Flag of The Gambia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_The_Gambia.svg) | Public domain |
| Timor-Leste | [Flag of East Timor.svg](https://commons.wikimedia.org/wiki/File:Flag_of_East_Timor.svg) | Public domain |
| Togo | [Flag of Togo (3-2).svg](https://commons.wikimedia.org/wiki/File:Flag_of_Togo_%283-2%29.svg) | Public domain |
| Tokelau | [Flag of Tokelau.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Tokelau.svg) | Public domain |
| Tonga | [Flag of Tonga.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Tonga.svg) | Public domain |
| Trinidad and Tobago | [Flag of Trinidad and Tobago.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Trinidad_and_Tobago.svg) | Public domain |
| Tristan da Cunha | [Flag of Tristan da Cunha.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Tristan_da_Cunha.svg) | Public domain |
| Tunisia | [Flag of Tunisia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Tunisia.svg) | Public domain |
| Turkey | [Flag of Turkey.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Turkey.svg) | Public domain |
| Turkmenistan | [Flag of Turkmenistan.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Turkmenistan.svg) | Public domain |
| Turks and Caicos Islands | [Flag of the Turks and Caicos Islands.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_Turks_and_Caicos_Islands.svg) | Public domain |
| Tuvalu | [Flag of Tuvalu.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Tuvalu.svg) | Public domain |
| Uganda | [Flag of Uganda.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Uganda.svg) | Public domain |
| Ukraine | [Flag of Ukraine.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Ukraine.svg) | Public domain |
| United Arab Emirates | [Flag of the United Arab Emirates.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_United_Arab_Emirates.svg) | Public domain |
| United Kingdom | [Flag of the United Kingdom (3-5).svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_United_Kingdom_%283-5%29.svg) | Public domain |
| United States | [Flag of the United States (DDD-F-416E specifications).svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_United_States_%28DDD-F-416E_specifications%29.svg) | Public domain |
| United States Minor Outlying Islands | [Flag of the United States.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_United_States.svg) | Public domain |
| United States Virgin Islands | [Flag of the United States Virgin Islands.svg](https://commons.wikimedia.org/wiki/File:Flag_of_the_United_States_Virgin_Islands.svg) | Public domain |
| Uruguay | [Flag of Uruguay.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Uruguay.svg) | Public domain |
| Uzbekistan | [Flag of Uzbekistan.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Uzbekistan.svg) | Public domain |
| Vanuatu | [Flag of Vanuatu.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Vanuatu.svg) | Public domain |
| Vatican City | [Flag of Vatican City (2023–present).svg](https://commons.wikimedia.org/wiki/File:Flag_of_Vatican_City_%282023%E2%80%93present%29.svg) | Public domain |
| Venezuela | [Flag of Venezuela.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Venezuela.svg) | Public domain |
| Vietnam | [Flag of Vietnam.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Vietnam.svg) | Public domain |
| Wallis and Futuna | [Flag of Wallis and Futuna.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Wallis_and_Futuna.svg) | Public domain |
| Yemen | [Flag of Yemen.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Yemen.svg) | Public domain |
| Zambia | [Flag of Zambia.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Zambia.svg) | Public domain |
| Zimbabwe | [Flag of Zimbabwe.svg](https://commons.wikimedia.org/wiki/File:Flag_of_Zimbabwe.svg) | Public domain |
| Åland | [Flag of Åland.svg](https://commons.wikimedia.org/wiki/File:Flag_of_%C3%85land.svg) | Public domain |
