/* APhim Profile Shop Catalog (Lazy-loaded on demand when opening Shop tab) */
(function () {
      const FRAME_VN_MAP = {
        'Mặc định (Không dùng khung)': 'Mặc định (Không dùng khung)',
        'Hugh the Rainbow': 'Cầu Vồng Hugh',
        'Phoenix': 'Phượng Hoàng Lửa',
        'Firecrackers': 'Pháo Hoa Rực Rỡ',
        'Flaming Sword': 'Thanh Kiếm Lửa',
        'RamenBowl': 'Tô Mì Ramen',
        'Steampunk Cat Ears': 'Tai Mèo Steampunk',
        'Lucky Envelopes': 'Bao Lì Xì May Mắn',
        'Magical Potion': 'Bình Thuốc Phép Thuật',
        'Akuma': 'Quỷ Thần Akuma',
        'Next Turn Button': 'Nút Lượt Kế Tiếp',
        'Snowglobe': 'Quả Cầu Tuyết',
        "Feelin'Nervous": 'Hồi Hộp Lo Lắng',
        'Lotus Flower': 'Hoa Sen Thanh Khiết',
        'Angry': 'Phẫn Nộ Tức Giận',
        'Owlbear Cub': 'Gấu Cú Con',
        'Straw Hat': 'Mũ Rơm Phiêu Lưu',
        'Heartbloom': 'Trái Tim Nở Hoa',
        'Candlelight': 'Ánh Nến Lung Linh',
        'Treasure and Key': 'Kho Báu & Chìa Khóa',
        'in Tears': 'Nước Mắt Rơi',
        'Butterflies': 'Bướm Đêm Huyền Bí',
        'Zombie Food': 'Thức Ăn Zombie',
        'Bubble Tea': 'Trà Sữa Trân Châu',
        'Witch Hat (Plum)': 'Mũ Phù Thủy Tím',
        'Shy': 'E Thẹn Ngượng Ngùng',
        'Black Hole': 'Hố Đen Vũ Trụ',
        'Mirage': 'Ảo Ảnh Sa Mạc',
        'UFO': 'Đĩa Bay UFO',
        'aespa Fanlight': 'Gậy Cổ Vũ aespa',
        'Sakura Warrior': 'Chiến Binh Sakura',
        'Fox Hat': 'Mũ Cáo Hồ Ly',
        'Lovestruck': 'Tình Si Say Đắm',
        'Crossbones': 'Đầu Lâu Xương Chéo',
        'Group Hug': 'Cái Ôm Ấm Áp',
        'Pipedream': 'Giấc Mộng Hư Ảo',
        'Hex Tiles': 'Gạch Lục Giác Neon',
        'Crystal Ball (Blue)': 'Cầu Pha Lê Lam',
        'In Love': 'Trái Tim Tình Yêu',
        'Hex Lights': 'Đèn Lục Giác Neon',
        'FRAG OUT': 'Lựu Đạn Bùng Nổ',
        'Solar Orbit': 'Quỹ Đạo Thái Dương',
        'The Monster You Created': 'Quái Vật Khải Huyền',
        "Good Ol'Pepper": 'Tiêu Đen Cổ Điển',
        'Fan Flourish': 'Quạt Xòe Hoàng Gia',
        'Skull Medallion': 'Huy Hiệu Đầu Lâu',
        'Tarrain Tiles': 'Địa Hình Ma Trận',
        "Feelin'Scrumptious": 'Thèm Thuồng Ngon Miệng',
        'Red Lantern': 'Lồng Đèn Đỏ',
        'Mooncaps (Blue)': 'Nấm Trăng Lam',
        'Honeyblossom': 'Hoa Mật Ngọt',
        'String Lights (Dusk)': 'Dây Đèn Hoàng Hôn',
        'Defensive Shield': 'Khiên Phòng Thủ',
        'Heartstrings (Blue)': 'Cung Đàn Tình Lam',
        'Magical Girl': 'Thiếu Nữ Phép Thuật',
        'Unicorn': 'Kỳ Lân Thần Thoại',
        'Chromawave': 'Sóng Sắc Màu Quang Phổ',
        'Rocket Puncher': 'Nắm Đấm Hỏa Tiễn',
        "Slither'n Snack": 'Rắn Săn Mồi',
        'Koi Pond': 'Hồ Cá Koi',
        'Faces of the Moon': 'Các Pha Mặt Trăng',
        'Dismay': 'Kinh Ngạc Thảng Thốt',
        'Sweat Drops': 'Giọt Mồ Hôi Bối Rối',
        'Lofi Girl Outfit': 'Trang Phục Lofi Girl',
        'Viper Poison Cloud': 'Khói Độc Viper',
        'Heartstrings (Red)': 'Cung Đàn Tình Đỏ',
        'Lunar Lanterns': 'Đèn Lồng Ánh Trăng',
        'String Lights (Ember)': 'Dây Đèn Tàn Lửa',
        'M. Bison': 'Đại Tướng M. Bison',
        'Ryu': 'Võ Sĩ Ryu',
        'Magic Portal (Purple)': 'Cổng Không Gian Tím',
        'Cozy Cat': 'Mèo Lười Ấm Áp',
        'Scallywag': 'Hải Tặc Tinh Nghịch',
        'Balance': 'Cân Bằng Thái Cực',
        'FISHBONES!': 'Khẩu Pháo FISHBONES',
        'String Lights': 'Dây Đèn Phát Sáng',
        'VALORANT Champions 2024': 'Quán Quân Champions',
        'Cannon Fire': 'Hỏa Lực Đại Bác',
        'Playful Lofi Cat': 'Mèo Lofi Tinh Nghịch',
        'Crystal Elk': 'Nai Pha Lê Huyền Ảo',
        'Magic Portal (Blue)': 'Cổng Không Gian Lam',
        'Implant': 'Cấy Ghép Cyber',
        'Cottage Home': 'Ngôi Nhà Ấm Cúng',
        'Bloomling': 'Mầm Hoa Nở Rộ',
        'Lightning': 'Sấm Sét Rực Sáng',
        'Mech flora': 'Hoa Cơ Giới Cyber',
        'Lava Lamp Bundle': 'Đèn Dung Nham Rực Lửa',
        'Mallow Jump': 'Kẹo Dẻo Bật Nhảy',
        'Dancing fairies': 'Tiên Nữ Nhảy Múa',
        'Air': 'Phong Khí Lốc Xoáy',
        'Rose Bearer': 'Đóa Hồng Tình Yêu',
        'Power by shimmer': 'Sức Mạnh Lấp Lánh',
        'Head in the clouds': 'Tâm Hồn Trên Mây',
        'fall leaves': 'Lá Rụng Mùa Thu',
        'Pirate captain': 'Thuyền Trưởng Hải Tặc',
        'Blade storm': 'Bão Kiếm Vô Song',
        'Guile': 'Chiến Binh Guile',
        'sproutling': 'Mầm Cây Nhỏ Xinh',
        'Midnight Sorceress': 'Phù Thủy Nửa Đêm',
        'fall Leaves': 'Lá Thu Vàng Bay',
        'Doodling': 'Nét Vẽ Tinh Nghịch',
        'Sleepy chilledcow': 'Chilledcow Buồn Ngủ',
        'Armamenter': 'Vũ Trang Cơ Giới',
        'Flame Chompers': 'Cắn Xé Rực Lửa',
        'Constellations': 'Chòm Sao Thiên Hà',
        'cat onesie': 'Bộ Đồ Mèo Đáng Yêu',
        'Strawberry Vine': 'Dây Dâu Tây Đỏ',
        'sakura lnk': 'Mực Nước Hoa Anh Đào',
        'spooky cat Ears': 'Tai Mèo Huyền Bí',
        'Dark Hood': 'Áo Choàng Bóng Tối',
        'sushi roll': 'Cuộn Cơm Sushi',
        'string Lights': 'Dây Đèn Neon',
        'Gelatinous Cube': 'Khối Gelatin Huyền Bí',
        "Feelin' awe": 'Choáng Ngợp Trầm Trồ',
        'Dice': 'Xúc Xắc May Rủi',
        'A hint of clove': 'Hương Hoa Đinh Hương',
        'Neon Nibbles': 'Bánh Neon Phát Sáng',
        'Water': 'Thủy Lưu Sóng Nước',
        "Dragon's smile": 'Nụ Cười Rồng Thiêng',
        'Joystick': 'Tay Cầm Chơi Game',
        'Spirit Embers': 'Tàn Lửa Linh Hồn',
        'Got xenoglossy': 'Tiếng Nói Ngoại Lai',
        'Kabuto': 'Mũ Giáp Kabuto',
        'Aurora': 'Bắc Cực Quang',
        'Dandelion Duo': 'Cặp Đôi Bồ Công Anh',
        'Rage': 'Cuồng Nộ Hừng Hực',
        'Fresh pine': 'Nhánh Thông Tươi Mới',
        'Ruby hearts': 'Trái Tim Hồng Ngọc',
        'city walls': 'Tường Thành Cổ Kính',
        'Polar Bear hat': 'Mũ Gấu Bắc Cực',
        'Dusk and Dawn': 'Hoàng Hôn & Bình Minh',
        "Reyna's leer": 'Nhãn Thuật Reyna',
        'Baby Displacer Beast': 'Quái Thú Dịch Chuyển',
        'oni mask': 'Mặt Nạ Quỷ Oni',
        'Fire': 'Ngọn Lửa Hủy Diệt',
        'Bowler hat': 'Mũ Quý Tộc Bowler',
        'The petal pack': 'Cánh Hoa Rơi',
        'The Anomaly': 'Dị Thường Không Gian',
        'cypher Neural Theft': 'Trộm Tâm Trí Cypher',
        'Devil': 'Ác Quỷ Ma Quái',
        'shocked': 'Kinh Hoàng Sửng Sốt',
        'Mooncaps': 'Nấm Đêm Mặt Trăng',
        'Helmsman': 'Người Cầm Lái Vĩ Đại',
        'cozy Headphones': 'Tai Nghe Êm Ái',
        'Fall Leaves': 'Lá Phong Rực Rỡ',
        'Kitsune': 'Hồ Ly Kitsune',
        'Brass beats': 'Nhịp Điệu Đồng Thau',
        'Glowing Runes': 'Cổ Ngữ Phát Sáng',
        "Snake's Hug": 'Vòng Ôm Rắn Thần',
        'Starry Eyed': 'Ánh Mắt Ngàn Sao',
        'Yoru Bundle': 'Gói Đặc Vụ Yoru',
        "Wizard's Staff": 'Trượng Pháp Sư',
        'The Hexcore': 'Lõi Công Nghệ Hexcore',
        'Juri': 'Sát Thủ Juri',
        'Rumbling': 'Rung Chuyển Đất Trời',
        'Earht': 'Địa Cầu Vững Chắc',
        'Gold Laurel Wreath': 'Vòng Nguyệt Quế Vàng',
        'Fairy & Pixie Bundle': 'Tiên Nữ Tí Hon',
        "Death's Edge": 'Lưỡi Đao Tử Thần',
        "Autumn's Arbor": 'Rừng Cây Mùa Thu',
        'Futuristic UI': 'Giao Diện Tương Lai',
        'Frame 196': 'Khung Cờ Libya',
        'Frame 197': 'Khung Cờ Algeria',
        'Frame 198': 'Khung Cờ Bahrain',
        'Frame 199': 'Khung Cờ Comoros',
        'Frame 200': 'Khung Cờ Tunisia',
        'Frame 201': 'Khung Cờ UAE',
        'Frame 202': 'Khung Cờ Somalia',
        'Frame 203': 'Khung Cờ Sudan',
        'Frame 204': 'Khung Cờ Syria',
        'Frame 205': 'Khung Cờ Yemen',
        'Frame 206': 'Khung Neon Phủ Sáng',
        'Frame 207': 'Khung Cờ Palestine',
        'Frame 208': 'Khung Cờ Qatar',
        'Frame 209': 'Khung Cờ Saudi Arabia',
        'Frame 210': 'Khung Cờ Jordan',
        'Frame 211': 'Khung Cờ Kuwait',
        'Frame 212': 'Khung Cờ Lebanon',
        'Frame 213': 'Khung Cờ Mauritania',
        'Frame 214': 'Khung Cờ Morocco',
        'Frame 215': 'Khung Cờ Djibouti',
        'Frame 216': 'Khung Cờ Ai Cập',
        'Frame 217': 'Khung Cờ Iraq',
        'Frame 218': 'Khung Kim Cương Xanh',
        'Frame 219': 'Khung Tinh Thể Hồng',
        'Frame 220': 'Khung Ma Thuật Vàng'
      };

        const allShopData = {
          frame: [
            {
              "id": "frame_none",
              "name": "Mặc định (Không dùng khung)",
              "rarity": "common",
              "price": 0,
              "frameImg": "",
              "class": "none"
            },
            {
              "id": "disc_frame_1352687418418921532",
              "name": "Hugh the Rainbow",
              "rarity": "common",
              "price": 0,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_0c0eeb351ae2cf48c6e1eee2cae49d40.png"
            },
            {
              "id": "disc_frame_1352687448228106302",
              "name": "Phoenix",
              "rarity": "common",
              "price": 150,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_0e839cd79500e7b68e2bbbed54790c28.png"
            },
            {
              "id": "disc_frame_1352687476317093888",
              "name": "Firecrackers",
              "rarity": "common",
              "price": 150,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_0f4f1b40921ce680b60007e94427d1f2.png"
            },
            {
              "id": "disc_frame_1352687565219692648",
              "name": "Flaming Sword",
              "rarity": "common",
              "price": 150,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_0f5d6c4dd8ae74662ee9c40722a56cbd.png"
            },
            {
              "id": "disc_frame_1352687609780113562",
              "name": "RamenBowl",
              "rarity": "common",
              "price": 150,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_001e956faa73bd0410c455234c62818f.png"
            },
            {
              "id": "disc_frame_1352687646475817051",
              "name": "Steampunk Cat Ears",
              "rarity": "common",
              "price": 150,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_1acbe609daec21fa5b866df9e5a42cb7.png"
            },
            {
              "id": "disc_frame_1352687706303500391",
              "name": "Lucky Envelopes",
              "rarity": "common",
              "price": 150,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_1b1df0ae8c2d34afd85da5c22a0d761a.png"
            },
            {
              "id": "disc_frame_1352687727283273788",
              "name": "Magical Potion",
              "rarity": "common",
              "price": 150,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_1dbc603c181999b9815cb426dfec71a6.png"
            },
            {
              "id": "disc_frame_1352687750910054440",
              "name": "Akuma",
              "rarity": "common",
              "price": 150,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_1e8cb6070b13f775a41384c84c5a53e1.png"
            },
            {
              "id": "disc_frame_1352687779103903754",
              "name": "Next Turn Button",
              "rarity": "common",
              "price": 150,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_2b95e7a4951a1a092e7870bf1d456262.png"
            },
            {
              "id": "disc_frame_1352687799467249694",
              "name": "Snowglobe",
              "rarity": "common",
              "price": 150,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_2ca5fb1ecf0dac410b38d76cb4aae7f9.png"
            },
            {
              "id": "disc_frame_1352687817125531759",
              "name": "Feelin'Nervous",
              "rarity": "common",
              "price": 150,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_2d792aad5003faf6809e26879a7eae6b.png"
            },
            {
              "id": "disc_frame_1352687886021034025",
              "name": "Lotus Flower",
              "rarity": "common",
              "price": 150,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_2e55d644e11acb6253dfa422eff16dfd.png"
            },
            {
              "id": "disc_frame_1352687923060936756",
              "name": "Angry",
              "rarity": "common",
              "price": 150,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_3c97a2d37f433a7913a1c7b7a735d000.png"
            },
            {
              "id": "disc_frame_1352687950558920748",
              "name": "Owlbear Cub",
              "rarity": "common",
              "price": 150,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_3c5743cedcb72131c58278278a97c143.png"
            },
            {
              "id": "disc_frame_1352687975795920928",
              "name": "Straw Hat",
              "rarity": "common",
              "price": 150,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_3d1e6078b2e4c8865e0ad0f429d651b1.png"
            },
            {
              "id": "disc_frame_1352688006338842714",
              "name": "Heartbloom",
              "rarity": "common",
              "price": 150,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_3e1fc3c7ee2e34e8176f4737427e8f4f.png"
            },
            {
              "id": "disc_frame_1352688027096584397",
              "name": "Candlelight",
              "rarity": "common",
              "price": 150,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_3f29e6edfe1cff43736f644cf1d01278.png"
            },
            {
              "id": "disc_frame_1352688047501611089",
              "name": "Treasure and Key",
              "rarity": "common",
              "price": 150,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_4c9f2ec29c05755456dbce45d8190ed4.png"
            },
            {
              "id": "disc_frame_1352688136488222821",
              "name": "in Tears",
              "rarity": "common",
              "price": 150,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_4cc97277177b166fd7d4af3bdb370815.png"
            },
            {
              "id": "disc_frame_1352688164925341844",
              "name": "Butterflies",
              "rarity": "rare",
              "price": 350,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_4cd9ae5a8d103c219eacd3674d7730cd.png"
            },
            {
              "id": "disc_frame_1352688185896992921",
              "name": "Zombie Food",
              "rarity": "rare",
              "price": 350,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_4f2b75e5adff09709702613ea0e2cb70.png"
            },
            {
              "id": "disc_frame_1352688217828233266",
              "name": "Bubble Tea",
              "rarity": "rare",
              "price": 350,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_5b1319abfc9f928479b68a73635f591d.png"
            },
            {
              "id": "disc_frame_1352688243153571911",
              "name": "Witch Hat (Plum)",
              "rarity": "rare",
              "price": 350,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_5e8abacc7a7454d6b08b5cc84cac1d80.png"
            },
            {
              "id": "disc_frame_1352688272836657297",
              "name": "Shy",
              "rarity": "rare",
              "price": 350,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_6b793a5f7e4e15eea6b10a4fde448511.png"
            },
            {
              "id": "disc_frame_1352688305011167307",
              "name": "Black Hole",
              "rarity": "rare",
              "price": 350,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_6d16b27d9415cafe3b289053644337c4.png"
            },
            {
              "id": "disc_frame_1352688338082988064",
              "name": "Mirage",
              "rarity": "rare",
              "price": 350,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_6d99f670de3fcee669660fe262e896ea.png"
            },
            {
              "id": "disc_frame_1352688400959799449",
              "name": "UFO",
              "rarity": "rare",
              "price": 350,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_6fdbddb6229453eac3bbb212edf5cd1c.png"
            },
            {
              "id": "disc_frame_1352688431376891965",
              "name": "aespa Fanlight",
              "rarity": "rare",
              "price": 350,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_007d64a922ff5773fb9464945de93c8e.png"
            },
            {
              "id": "disc_frame_1352688457037910088",
              "name": "Sakura Warrior",
              "rarity": "rare",
              "price": 350,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_7cf09c7e78d6eb35ae354acc1d5cc676.png"
            },
            {
              "id": "disc_frame_1352688484300882133",
              "name": "Fox Hat",
              "rarity": "rare",
              "price": 350,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_7d305bca6cf371df98c059f9d2ef05e4.png"
            },
            {
              "id": "disc_frame_1352688511169466368",
              "name": "Lovestruck",
              "rarity": "rare",
              "price": 350,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_7f44d538ec830f479605f7bf8720afda.png"
            },
            {
              "id": "disc_frame_1352688535949541542",
              "name": "Crossbones",
              "rarity": "rare",
              "price": 350,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_7f863078aee4932cd50ee4e3b55d3035.png"
            },
            {
              "id": "disc_frame_1352688607072223346",
              "name": "Group Hug",
              "rarity": "rare",
              "price": 350,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_8ad98d25ee4e4512704f759476eeb294.png"
            },
            {
              "id": "disc_frame_1352688633144147999",
              "name": "Pipedream",
              "rarity": "rare",
              "price": 350,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_8c17e799bfeffa797042569a1ebcafc0.png"
            },
            {
              "id": "disc_frame_1352688660683952178",
              "name": "Hex Tiles",
              "rarity": "rare",
              "price": 350,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_8dddba8c2a9704a943bb7020a3d0a418.png"
            },
            {
              "id": "disc_frame_1352688718753824790",
              "name": "Crystal Ball (Blue)",
              "rarity": "rare",
              "price": 350,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_8ee8ae54bddfcb17d7d5c5f9bce41c0d.png"
            },
            {
              "id": "disc_frame_1352688769211568149",
              "name": "In Love",
              "rarity": "rare",
              "price": 350,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_8ffa2ba9bff18e96b76c2e66fd0d7fa3.png"
            },
            {
              "id": "disc_frame_1352688796176613546",
              "name": "Hex Lights",
              "rarity": "rare",
              "price": 350,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_09bb4197c743ea31b7eb052eddd3e892.png"
            },
            {
              "id": "disc_frame_1352688824165072956",
              "name": "FRAG OUT",
              "rarity": "rare",
              "price": 350,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_09de63526a45be1ddac70e84718ee04a.png"
            },
            {
              "id": "disc_frame_1352688892385562714",
              "name": "Solar Orbit",
              "rarity": "epic",
              "price": 800,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_9a6bf0ab30a6719d6eb09fa4996984ca.png"
            },
            {
              "id": "disc_frame_1352688917081624607",
              "name": "The Monster You Created",
              "rarity": "epic",
              "price": 800,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_9bc421cef4bdcfffeb2344b44ad91b44.png"
            },
            {
              "id": "disc_frame_1352688939907027080",
              "name": "Good Ol'Pepper",
              "rarity": "epic",
              "price": 800,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_9cc1c1426ea5478aac7be6cdefdbc568.png"
            },
            {
              "id": "disc_frame_1352689042474664017",
              "name": "Fan Flourish",
              "rarity": "epic",
              "price": 800,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_9d2ff9685be0c668ef6990b0035fac17.png"
            },
            {
              "id": "disc_frame_1352689087655579730",
              "name": "Skull Medallion",
              "rarity": "epic",
              "price": 800,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_9d67a1cbf81fe7197c871e94f619b04b.png"
            },
            {
              "id": "disc_frame_1352689118374793286",
              "name": "Tarrain Tiles",
              "rarity": "epic",
              "price": 800,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_9d95e36bc282523fddc63d31a8d01091.png"
            },
            {
              "id": "disc_frame_1352689152877002843",
              "name": "Feelin'Scrumptious",
              "rarity": "epic",
              "price": 800,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_9d35467f282b8c72a26f5aa40aa2a637.png"
            },
            {
              "id": "disc_frame_1352689219063255172",
              "name": "Red Lantern",
              "rarity": "epic",
              "price": 800,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_9e16d86b2887eb2a3bed36a5b8876935.png"
            },
            {
              "id": "disc_frame_1352689708521623694",
              "name": "Mooncaps (Blue)",
              "rarity": "epic",
              "price": 800,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_25f7407a6a0c5de43736a1f24c3b7979.png"
            },
            {
              "id": "disc_frame_1352689726620045322",
              "name": "Honeyblossom",
              "rarity": "epic",
              "price": 800,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_27bbf0b53b1054cf61e9a4c0e8d4027f.png"
            },
            {
              "id": "disc_frame_1352689749915209910",
              "name": "String Lights (Dusk)",
              "rarity": "epic",
              "price": 800,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_28e531da18a80b8287837332154c5f58.png"
            },
            {
              "id": "disc_frame_1352689842177179739",
              "name": "Defensive Shield",
              "rarity": "epic",
              "price": 800,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_29a0533cb3de61aa8179810188f3830d.png"
            },
            {
              "id": "disc_frame_1352690651065614386",
              "name": "Heartstrings (Blue)",
              "rarity": "epic",
              "price": 800,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_42cc3fe7133523096466102e7a222003.png"
            },
            {
              "id": "disc_frame_1352690708863123569",
              "name": "Magical Girl",
              "rarity": "epic",
              "price": 800,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_45f7f9975255971b197d34d77fb50ede.png"
            },
            {
              "id": "disc_frame_1352690738680565934",
              "name": "Unicorn",
              "rarity": "epic",
              "price": 800,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_47c0f4b4a837894998d5a316acf74f87.png"
            },
            {
              "id": "disc_frame_1352690760096419902",
              "name": "Chromawave",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_49c479e15533fb4c02eb320c9c137433.png"
            },
            {
              "id": "disc_frame_1352690799728529560",
              "name": "Rocket Puncher",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_49ed38f73003e2e182f77190af0a0a56.png"
            },
            {
              "id": "disc_frame_1352690823388725409",
              "name": "Slither'n Snack",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_49ffdb1883d8c644a8eb68711ee58be9.png"
            },
            {
              "id": "disc_frame_1352690853906350131",
              "name": "Koi Pond",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_50b440810b1bbd89f6284f36d40ad0af.png"
            },
            {
              "id": "disc_frame_1352690918247108608",
              "name": "Faces of the Moon",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_50cfb73a4c52235363491855d3c3c3bc.png"
            },
            {
              "id": "disc_frame_1352690993832656939",
              "name": "Dismay",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_51d3bb502109eec26c76386ec980bc8b.png"
            },
            {
              "id": "disc_frame_1352691036043870249",
              "name": "Sweat Drops",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_55c9d0354290afa8b7fe47ea9bd7dbcf.png"
            },
            {
              "id": "disc_frame_1352691059309940816",
              "name": "Lofi Girl Outfit",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_60cb281fac6d8f558efaf6dd9fe4dbe4.png"
            },
            {
              "id": "disc_frame_1352691081883684954",
              "name": "Viper Poison Cloud",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_62cd9d7c0031a7c1eb5ad5cc96992189.png"
            },
            {
              "id": "disc_frame_1352691113173061683",
              "name": "Heartstrings (Red)",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_63a69109db554a66764cbe61c6e556ef.png"
            },
            {
              "id": "disc_frame_1352691135067459586",
              "name": "Lunar Lanterns",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_63b29ec5b1ea6bb01c2251049838d822.png"
            },
            {
              "id": "disc_frame_1352691229426712658",
              "name": "String Lights (Ember)",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_63d17f42ee46a843d99a58655910bc6a.png"
            },
            {
              "id": "disc_frame_1352691255334670466",
              "name": "M. Bison",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_66f69effef43b4f7c4f5d0739079a947.png"
            },
            {
              "id": "disc_frame_1352691293532323920",
              "name": "Ryu",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_68cb6c21d6222cd9285c08068f39873d.png"
            },
            {
              "id": "disc_frame_1352691337694019626",
              "name": "Magic Portal (Purple)",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_72d1fd7c47cc7a98c8f64d175773344b.png"
            },
            {
              "id": "disc_frame_1352691394426306601",
              "name": "Cozy Cat",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_77b7b6a740a9451e1ef39c0252154ef8.png"
            },
            {
              "id": "disc_frame_1352691419080560700",
              "name": "Scallywag",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_78f326d95c0193c317470e3e81db81e7.png"
            },
            {
              "id": "disc_frame_1352691512143777956",
              "name": "Balance",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_82e4df4028396ad5ccaaafb397fa6248.png"
            },
            {
              "id": "disc_frame_1352691761096425493",
              "name": "FISHBONES!",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_84a67b33ef5b75e17f858a95648c973f.png"
            },
            {
              "id": "disc_frame_1352691788103548969",
              "name": "String Lights",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_88f42fb7360d8224a670a50c3496f315.png"
            },
            {
              "id": "disc_frame_1352691811377741834",
              "name": "VALORANT Champions 2024",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_90e0dce3cc48c4a9607b6d41209c737e.png"
            },
            {
              "id": "disc_frame_1352691833905614918",
              "name": "Cannon Fire",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_91a33236cf2728310a3a29bbdc8e0d29.png"
            },
            {
              "id": "disc_frame_1352691863324459141",
              "name": "Playful Lofi Cat",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_96f65d0aacc4a94b50ef7fb656d5826d.png"
            },
            {
              "id": "disc_frame_1352691886514770042",
              "name": "Crystal Elk",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_98c7600d304b86ca3b18272e1da05559.png"
            },
            {
              "id": "disc_frame_1352691919498645605",
              "name": "Magic Portal (Blue)",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_98cf94e029ac79c5b377413d1a2bd82f.png"
            },
            {
              "id": "disc_frame_1352691945964568749",
              "name": "Implant",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_172fa9da0af8698e37f5e5de76637439.png"
            },
            {
              "id": "disc_frame_1352691999261851779",
              "name": "Cottage Home",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_210b82b98876083ce393ecd92eb07260.png"
            },
            {
              "id": "disc_frame_1352692107332157602",
              "name": "Bloomling",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_306a56249fe3c3d2bc7a30041cb63e0e.png"
            },
            {
              "id": "disc_frame_1352692128836223108",
              "name": "Lightning",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_365eed4178528fe8293c4212e8e2d5cb.png"
            },
            {
              "id": "disc_frame_1352692175095206049",
              "name": "Mech flora",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_459cf2afde41f01559a4a4204ab81767.png"
            },
            {
              "id": "disc_frame_1352692217273389066",
              "name": "Lava Lamp Bundle",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_462b0bddc07dd495765fe12abe8b077f.png"
            },
            {
              "id": "disc_frame_1352692240333410386",
              "name": "Mallow Jump",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_492f6b54b761c0a14d9dbc9c98aaa0f5.png"
            },
            {
              "id": "disc_frame_1352692264907968694",
              "name": "Dancing fairies",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_535aa3354b1a7395c271bb2f53be4275.png"
            },
            {
              "id": "disc_frame_1352692287074861078",
              "name": "Air",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_554b7c34f7b6c709f19535aacb128e7b.png"
            },
            {
              "id": "disc_frame_1352692307270570004",
              "name": "Rose Bearer",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_555ad9b90a13534180b9274d013e3651.png"
            },
            {
              "id": "disc_frame_1352692335942701156",
              "name": "Power by shimmer",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_609fb5c17a4d5ff2e2bec1a1931a9caa.png"
            },
            {
              "id": "disc_frame_1352692355722907833",
              "name": "Head in the clouds",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_670b722e56740d11d1e6fe55b8094013.png"
            },
            {
              "id": "disc_frame_1352692381627060275",
              "name": "fall leaves",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_720a2045510ec16f9878237d2ff9873f.png"
            },
            {
              "id": "disc_frame_1352692425881157674",
              "name": "Pirate captain",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_798a5bcbb11067e4d9ab339e51d2a16c.png"
            },
            {
              "id": "disc_frame_1352692487805730907",
              "name": "Blade storm",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_904b1989077c91fca1168d39bfcaa0a4.png"
            },
            {
              "id": "disc_frame_1352692508408156221",
              "name": "Guile",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_993ac691660d3d67b500d995e121b220.png"
            },
            {
              "id": "disc_frame_1352693177865338994",
              "name": "sproutling",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_3012fad396abbf24e325431800b51510.png"
            },
            {
              "id": "disc_frame_1352693202444091394",
              "name": "Midnight Sorceress",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_4430a4ee89b7fba456e765db21f38485.png"
            },
            {
              "id": "disc_frame_1352693244877602906",
              "name": "fall Leaves",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_5087f7f988bd1b2819cac3e33d0150f5.png"
            },
            {
              "id": "disc_frame_1352693265073307761",
              "name": "Doodling",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_5873ecaa76fb549654b40095293f902e.png"
            },
            {
              "id": "disc_frame_1352693289643409479",
              "name": "Sleepy chilledcow",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_6649e251a23f24935471ee02c212675b.png"
            },
            {
              "id": "disc_frame_1352693320580730973",
              "name": "Armamenter",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_6912c651e979fbfdc479ed082a571513.png"
            },
            {
              "id": "disc_frame_1352693353027731476",
              "name": "Flame Chompers",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_8396e9830e3e288cd3aaa6daf18b605a.png"
            },
            {
              "id": "disc_frame_1352693385877520388",
              "name": "Constellations",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_8552f9857793aed0cf816f370e2df3be.png"
            },
            {
              "id": "disc_frame_1352693406949970104",
              "name": "cat onesie",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_9661cf3296ac236d8815e3f5b809a467.png"
            },
            {
              "id": "disc_frame_1352693430224158802",
              "name": "Strawberry Vine",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_9867b1ba56601e745cfe741e6b00b835.png"
            },
            {
              "id": "disc_frame_1352693460288929843",
              "name": "sakura lnk",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_13913a00bd9990ab4102a3bf069f0f3f.png"
            },
            {
              "id": "disc_frame_1352693571765141534",
              "name": "spooky cat Ears",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_33656b7ed12cde00c1826b654cf65590.png"
            },
            {
              "id": "disc_frame_1352693599590154470",
              "name": "Dark Hood",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_41445f736db3525135b6b9e1122f2254.png"
            },
            {
              "id": "disc_frame_1352693617424072735",
              "name": "sushi roll",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_44045ae47175eaca4ed1b4d889b62b27.png"
            },
            {
              "id": "disc_frame_1352693640862105601",
              "name": "string Lights",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_47136c333dc989a0f0f9852e878d3844.png"
            },
            {
              "id": "disc_frame_1352693685904605215",
              "name": "Gelatinous Cube",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_66604bb5c9351541f30c20a4e78c239c.png"
            },
            {
              "id": "disc_frame_1352693708272828508",
              "name": "Feelin' awe",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_89155faed81b205d59fbbefa4316952d.png"
            },
            {
              "id": "disc_frame_1352693734965510174",
              "name": "Dice",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_94191be95bb9c471ff17644f3639eb6d.png"
            },
            {
              "id": "disc_frame_1352693762416971926",
              "name": "A hint of clove",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_98555e40cc6802bd3a4fed906af1d992.png"
            },
            {
              "id": "disc_frame_1352693800526680106",
              "name": "Neon Nibbles",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_126219d37fa9422dab6a075064453750.png"
            },
            {
              "id": "disc_frame_1352693820197834762",
              "name": "Water",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_250640ab00a8837a1d56f35879138177.png"
            },
            {
              "id": "disc_frame_1352693842612060294",
              "name": "Dragon's smile",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_445566ed965b2c1632a5b45c92f32d11.png"
            },
            {
              "id": "disc_frame_1352693884920008816",
              "name": "Joystick",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_795573a62c6d9b583f3029100f90d56b.png"
            },
            {
              "id": "disc_frame_1352693911243591731",
              "name": "Spirit Embers",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_1005898c6acf56a9ac5010baf444f6fd.png"
            },
            {
              "id": "disc_frame_1352693968386920540",
              "name": "Got xenoglossy",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_35713167cc82e0f408c26dfc032a7f0f.png"
            },
            {
              "id": "disc_frame_1352694027215962113",
              "name": "Kabuto",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_084353360ae4f9b5b3b5f186e5525de0.png"
            },
            {
              "id": "disc_frame_1352694050289094759",
              "name": "Aurora",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_386445551be850bb16b73a225d0d0602.png"
            },
            {
              "id": "disc_frame_1352694063567999048",
              "name": "Dandelion Duo",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_629689577fa1da2ef0061a5a8c930de1.png"
            },
            {
              "id": "disc_frame_1352694081611890831",
              "name": "Rage",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_a0db4314b8cc271c8f472357aa895005.png"
            },
            {
              "id": "disc_frame_1352694121873281086",
              "name": "Fresh pine",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_a0fafb7c7ee7f1e5b1442f44f3aa14b7.png"
            },
            {
              "id": "disc_frame_1352694149530390549",
              "name": "Ruby hearts",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_a1c0581971d4a296908829289fea2c47.png"
            },
            {
              "id": "disc_frame_1352694177770639443",
              "name": "city walls",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_a4e8e02dbbba6889428c744df7aa5a81.png"
            },
            {
              "id": "disc_frame_1352694220980355195",
              "name": "Polar Bear hat",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_a7e6467b5332ab7a2b725aa225e6c752.png"
            },
            {
              "id": "disc_frame_1352694253116985364",
              "name": "Dusk and Dawn",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_a44e9335ea869639fdf812f3642a56a6.png"
            },
            {
              "id": "disc_frame_1352694278773543012",
              "name": "Reyna's leer",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_a87e3efa4de2956331831681231ce63b.png"
            },
            {
              "id": "disc_frame_1352694314739695658",
              "name": "Baby Displacer Beast",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_a842a9cf76fdaf91a6354937b31ecdef.png"
            },
            {
              "id": "disc_frame_1352694339842871419",
              "name": "oni mask",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_a21393f8a2cb8eafbdfb5364fb1cbbae.png"
            },
            {
              "id": "disc_frame_1352694362345308230",
              "name": "Fire",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_a065206df7b011a5510e4e5bca7d49be.png"
            },
            {
              "id": "disc_frame_1352694406507139236",
              "name": "Bowler hat",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_a67833d0f3138d7dcdee98c39eae33d7.png"
            },
            {
              "id": "disc_frame_1352694485968224357",
              "name": "The petal pack",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_ab95c78401ce4ec85c25a6d308db9d85.png"
            },
            {
              "id": "disc_frame_1352694765300219986",
              "name": "The Anomaly",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_af5ee420e5f860ff2cdbb5fa4633f2cf.png"
            },
            {
              "id": "disc_frame_1352694791770476544",
              "name": "cypher Neural Theft",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_b1efe77f379c6c9c6e47e6b6299d5a7d.png"
            },
            {
              "id": "disc_frame_1352694867980980306",
              "name": "Devil",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_b4dcf63b6af2e20cba91af61c0e3a8a7.png"
            },
            {
              "id": "disc_frame_1352694908854468739",
              "name": "shocked",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_b98e8b204d59882fb7f9f7c86922c0bf.png"
            },
            {
              "id": "disc_frame_1352694928404385876",
              "name": "Mooncaps",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_b13180be7866281f6fa588a49dd7feb0.png"
            },
            {
              "id": "disc_frame_1352694972104572958",
              "name": "Helmsman",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_b98093bb7723235a4cd2792762795640.png"
            },
            {
              "id": "disc_frame_1352695043420459172",
              "name": "cozy Headphones",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_bb71042ccd2ca277a69f086a4f3354d0.png"
            },
            {
              "id": "disc_frame_1352696581907943577",
              "name": "Fall Leaves",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_bc63175fe462d8748b68ea5179249418.png"
            },
            {
              "id": "disc_frame_1352696607715360902",
              "name": "Kitsune",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_be111e4303d634c55500202a61656e0b.png"
            },
            {
              "id": "disc_frame_1352696804558373021",
              "name": "Brass beats",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_bfaeda83edb41e78250eedc71bed31fc.png"
            },
            {
              "id": "disc_frame_1352696831217369209",
              "name": "soul Leaving Body",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_c3c09bd122898be35093d0d59850f627.png"
            },
            {
              "id": "disc_frame_1352696854491693117",
              "name": "cat Ears",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_c3cffc19e9784f7d0b005eecdf1b566e.png"
            },
            {
              "id": "disc_frame_1352696975203762186",
              "name": "ARadiating Energy",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_c7e1751e8122f1b475cb3006966fb28c.png"
            },
            {
              "id": "disc_frame_1352697057424707665",
              "name": "Wizard Hat",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_c25b962e5cabb9a656f02c50095d6496.png"
            },
            {
              "id": "disc_frame_1352697077485797480",
              "name": "shuriken's mark",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_c32ce5680d4be96e059790ad493aa0fe.png"
            },
            {
              "id": "disc_frame_1352697154413662371",
              "name": "omen's cowl",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_c45abe8c7585fdb41b8d8d4d666f1588.png"
            },
            {
              "id": "disc_frame_1352697251914317835",
              "name": "Autumn crown",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_c509c4760e5e1a50fa341d68f3c1901b.png"
            },
            {
              "id": "disc_frame_1352697387529015310",
              "name": "Digital Sunrise",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_cc83efd93ecd6e41857449c3c0ef9b22.png"
            },
            {
              "id": "disc_frame_1352697419321839847",
              "name": "Golden Hex",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_ccee9031d66bc0f2d7ed0c6178d01784.png"
            },
            {
              "id": "disc_frame_1352697445313806449",
              "name": "E.D Hacker",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_cdca4a092a03b16b94e50289fe3f7bd1.png"
            },
            {
              "id": "disc_frame_1352697497419780278",
              "name": "Malefic Crown",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_d1ea7b8650bf3d64a03304c2ceb7d089.png"
            },
            {
              "id": "disc_frame_1352697518995144714",
              "name": "Magical Wand",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_d3a9c3a1c89ccb0e1ab8724a5c965f48.png"
            },
            {
              "id": "disc_frame_1352697535453724744",
              "name": "DISXCORE Headset",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_d3da36040163ee0f9176dfe7ced45cdc.png"
            },
            {
              "id": "disc_frame_1352697562724827166",
              "name": "Flux Alchemy",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_d8d93c7a53c0dd07a4074b745210434d.png"
            },
            {
              "id": "disc_frame_1352697583205613610",
              "name": "Glowing Runes",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_d650e22f6c4bab4fc0969e9d35edbcb0.png"
            },
            {
              "id": "disc_frame_1352697616067985539",
              "name": "Snake's Hug",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_d859cee893cffd5dd0fa17a6caea44e0.png"
            },
            {
              "id": "disc_frame_1352697629829628077",
              "name": "Starry Eyed",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_d72066b8cecbadd9fc951913ebcc384f.png"
            },
            {
              "id": "disc_frame_1352697650029400134",
              "name": "Yoru Bundle",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_da532f804b47f1681006c2996eb07b2a.png"
            },
            {
              "id": "disc_frame_1352697675367317564",
              "name": "Wizard's Staff",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_db9baf0ba7cf449d2b027c06309dbe8d.png"
            },
            {
              "id": "disc_frame_1352697694774366228",
              "name": "The Hexcore",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_dbb1abd90367c1a31a94f7e162f3a3c3.png"
            },
            {
              "id": "disc_frame_1352697712050442331",
              "name": "Juri",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_dcfe10bac4a782ffb5eefef7a8003115.png"
            },
            {
              "id": "disc_frame_1352697728097845382",
              "name": "Rumbling",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_df5442048d7d5b8b8906f3a9cd93f0ab.png"
            },
            {
              "id": "disc_frame_1352697747807145994",
              "name": "Mix string Light bundle",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_dff769a0f922bb56ab0d4ba2bcbacfae.png"
            },
            {
              "id": "disc_frame_1352697764852535377",
              "name": "Sakura scholar",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_e0a2df84cf7eb8e098a13e37ec9027c1.png"
            },
            {
              "id": "disc_frame_1352697789502587005",
              "name": "Rainy Mood",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_e8c11f139e55dac538cdaafb3caa2317.png"
            },
            {
              "id": "disc_frame_1352697809866063984",
              "name": "Aim For Love",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_e60cc4d7f4d8a6e79dd8cc67d2b13d6c.png"
            },
            {
              "id": "disc_frame_1352697831517065247",
              "name": "Clyde invaders",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_e72e44eeea89e92dc02c9bec8b02d158.png"
            },
            {
              "id": "disc_frame_1352697856972292126",
              "name": "Glitch",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_e90ebc0114e7bdc30353c8b11953ea41.png"
            },
            {
              "id": "disc_frame_1352697872679829636",
              "name": "UwU XP",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_e257ca83b5b164968fd036f69dbb2ad9.png"
            },
            {
              "id": "disc_frame_1352697894125441114",
              "name": "Cozy POST-IT",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_e671277ab6d18c0de00871347eed94a7.png"
            },
            {
              "id": "disc_frame_1352697946075959401",
              "name": "Eldritch Ring",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_ef6fe8b27123eacccebe51c92a61587c.png"
            },
            {
              "id": "disc_frame_1352697965634130036",
              "name": "Aracanist Bundle",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_ef8d97374ffdbf140df1164be6c69e46.png"
            },
            {
              "id": "disc_frame_1352697985758265397",
              "name": "Starlight Whales",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_efe3081ee3359a77b515575b5f7bc8c0.png"
            },
            {
              "id": "disc_frame_1352698006889168916",
              "name": "Timekeeper's Clock",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_f1c60c026aa89971e360ba88643d92c0.png"
            },
            {
              "id": "disc_frame_1352698022596710462",
              "name": "Ki Energy",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_f3af281c65cf0cf590e9e1f59e9c6cf6.png"
            },
            {
              "id": "disc_frame_1352698039193567346",
              "name": "Port of Soul",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_f4fcdab859b2eab1874fbe7182d5aa26.png"
            },
            {
              "id": "disc_frame_1352698064510386300",
              "name": "Azure Dice Roll Bundle",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_f8ffeba6f389d1475c8794ca88b59785.png"
            },
            {
              "id": "disc_frame_1352698086086021162",
              "name": "Feelin' Panic",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_f11c214394044d001d81c983dcab354f.png"
            },
            {
              "id": "disc_frame_1352699002910408835",
              "name": "A sphere of gusting wind swirls around the avatar.",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_f081c6b2c85c5ebe5df42f1c24d45bb5.png"
            },
            {
              "id": "disc_frame_1352699027686297663",
              "name": "Bunny Zzzs",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_f438bb9b2f25ac55058fc169ecc8096e.png"
            },
            {
              "id": "disc_frame_1352699041737080902",
              "name": "Ken",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_f524554b7f42a214d15c226c344a5357.png"
            },
            {
              "id": "disc_frame_1352699058581540967",
              "name": "Oasis",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_f740031cc97d1b7eb73c0d0ac1dd09f3.png"
            },
            {
              "id": "disc_frame_1352699090789601291",
              "name": "Cat Ear Headset",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_fa39ba4d9eff38d2eeb47ebcb623e4ca.png"
            },
            {
              "id": "disc_frame_1352699125149208626",
              "name": "Earht",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_fa014594d4b2b4249e1098c0adc85b47.png"
            },
            {
              "id": "disc_frame_1352699175698960556",
              "name": "Gold Laurel Wreath",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_fcb0de14da228879b455f1f1d3919749.png"
            },
            {
              "id": "disc_frame_1352699197501214732",
              "name": "Fairy & Pixie Bundle",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_fe3c76cac2adf426832a7e495e8329d3.png"
            },
            {
              "id": "disc_frame_1352699217994321951",
              "name": "Death's Edge",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_fe63036018fefb8abe3172383497e3bf.png"
            },
            {
              "id": "disc_frame_1352699238735413403",
              "name": "Autumn's Arbor",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_fead934c894e95e070d8a0301f9f0b27.png"
            },
            {
              "id": "disc_frame_1352699261078474864",
              "name": "Futuristic UI",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_fed43ab12698df65902ba06727e20c0e.png"
            },
            {
              "id": "disc_frame_Libya",
              "name": "Frame 196",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/VJ7q2FV/ezgif-7-a2ecd1b7f9.png"
            },
            {
              "id": "disc_frame_Algeria",
              "name": "Frame 197",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/C7Zdqnp/ezgif-1-148d3d8ea9.png"
            },
            {
              "id": "disc_frame_Bahrain",
              "name": "Frame 198",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/Dr5gMvn/ezgif-1-bf03b81f9d.png"
            },
            {
              "id": "disc_frame_Comoros",
              "name": "Frame 199",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/9nqKx3b/ezgif-1-f0b73c7a9f.png"
            },
            {
              "id": "disc_frame_Tunisia",
              "name": "Frame 200",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/Ksqq6d7/ezgif-7-727033509f.png"
            },
            {
              "id": "disc_frame_UAE",
              "name": "Frame 201",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/mSRswm8/ezgif-7-637d28d3db.png"
            },
            {
              "id": "disc_frame_Somalia",
              "name": "Frame 202",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/Sn84j7t/ezgif-7-0f127c7b46.png"
            },
            {
              "id": "disc_frame_Sudan",
              "name": "Frame 203",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/TLTD2Jk/ezgif-7-b07f2e63fe.png"
            },
            {
              "id": "disc_frame_Syria",
              "name": "Frame 204",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/dQvcZQp/ezgif-7-369d86d58c.png"
            },
            {
              "id": "disc_frame_Yemen",
              "name": "Frame 205",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/kDF5G5v/ezgif-7-ea2030a439.png"
            },
            {
              "id": "disc_frame_Overlay",
              "name": "Frame 206",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/hZD0mmM/ezgif-7-699c07f6f4.png"
            },
            {
              "id": "disc_frame_Palestine",
              "name": "Frame 207",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/w6b12fc/ezgif-7-5217c6ff98.png"
            },
            {
              "id": "disc_frame_Qatar",
              "name": "Frame 208",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/xs2Lktj/ezgif-7-44263314da.png"
            },
            {
              "id": "disc_frame_Saudi",
              "name": "Frame 209",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/rGYFpWw/ezgif-7-8da0a9f5eb.png"
            },
            {
              "id": "disc_frame_Jordan",
              "name": "Frame 210",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/hyBBCB7/ezgif-7-df80ea6e6e.png"
            },
            {
              "id": "disc_frame_Kuwait",
              "name": "Frame 211",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/y58DkH5/ezgif-7-af7e8c28ab.png"
            },
            {
              "id": "disc_frame_Lebanon",
              "name": "Frame 212",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/LPYNzGG/ezgif-7-d9dc5b4cc6.png"
            },
            {
              "id": "disc_frame_Mauritania",
              "name": "Frame 213",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/8mZKC19/ezgif-7-f78d395b85.png"
            },
            {
              "id": "disc_frame_Morocco",
              "name": "Frame 214",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/kSdbdCn/ezgif-7-f3b2fab832.png"
            },
            {
              "id": "disc_frame_Djibouti",
              "name": "Frame 215",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/cQFNw8G/ezgif-1-92158fd061.png"
            },
            {
              "id": "disc_frame_Egypt",
              "name": "Frame 216",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/hs9GjBp/ezgif-7-f21e193074.png"
            },
            {
              "id": "disc_frame_iraq",
              "name": "Frame 217",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://i.ibb.co/Q6CLZyM/ezgif-7-126237475a.png"
            },
            {
              "id": "disc_frame_218",
              "name": "Frame 218",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_5a83f9d1a5d3dd28d8e5459e35800cba.png"
            },
            {
              "id": "disc_frame_219",
              "name": "Frame 219",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_5c1c8c67a6578f56736a5e8afacdde43.png"
            },
            {
              "id": "disc_frame_220",
              "name": "Frame 220",
              "rarity": "legendary",
              "price": 1500,
              "frameImg": "https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_5d3c5c51ef1e53fc1db9aad9c1a3b6e3.png"
            }
          ],
          name_color: [
            // Phổ thông (5)
            { id: 'color_default', name: 'Mặc định', rarity: 'common', price: 0, textStyle: '' },
            { id: 'color_gold', name: 'Vàng Hoàng Kim', rarity: 'common', price: 100, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #fef08a 18%, #f59e0b 45%, #b45309 60%, #fef08a 75%, #ffffff 88%, #d97706 100%); background-size: 250% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #d97706) drop-shadow(0 2px 0 #b45309) drop-shadow(0 3px 0 #78350f) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 8px rgba(245,158,11,0.6)); font-weight: 900; animation: nameShimmerGlint 2.4s linear infinite;' },
            { id: 'color_cyan', name: 'Xanh Cyberpunk', rarity: 'common', price: 150, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #cffafe 18%, #38bdf8 45%, #0284c7 65%, #a5f3fc 78%, #ffffff 88%, #0369a1 100%); background-size: 250% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #0284c7) drop-shadow(0 2px 0 #0369a1) drop-shadow(0 3px 0 #075985) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 8px rgba(56,189,248,0.6)); font-weight: 900; animation: nameGradientWave 2s linear infinite;' },
            { id: 'color_pink', name: 'Hồng Neon', rarity: 'common', price: 180, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #fce7f3 18%, #f472b6 45%, #db2777 65%, #fbcfe8 78%, #ffffff 88%, #9d174d 100%); background-size: 250% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #db2777) drop-shadow(0 2px 0 #be185d) drop-shadow(0 3px 0 #831843) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 8px rgba(236,72,153,0.6)); font-weight: 900; animation: nameGradientWave 1.9s linear infinite, nameNeonPulse 2.2s ease-in-out infinite;' },
            { id: 'color_silver', name: 'Bạc Platinum', rarity: 'common', price: 200, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #f8fafc 20%, #cbd5e1 45%, #64748b 65%, #ffffff 78%, #cbd5e1 88%, #475569 100%); background-size: 250% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #94a3b8) drop-shadow(0 2px 0 #64748b) drop-shadow(0 3px 0 #475569) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 6px rgba(203,213,225,0.6)); font-weight: 900; animation: nameShimmerGlint 2.6s linear infinite;' },

            // Hiếm (7)
            { id: 'color_purple', name: 'Tím Cyber', rarity: 'rare', price: 250, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #f3e8ff 18%, #c084fc 45%, #7e22ce 65%, #e9d5ff 78%, #ffffff 88%, #581c87 100%); background-size: 250% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #9333ea) drop-shadow(0 2px 0 #7e22ce) drop-shadow(0 3px 0 #581c87) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 8px rgba(192,132,252,0.6)); font-weight: 900; animation: nameGradientWave 2.2s linear infinite;' },
            { id: 'color_amber', name: 'Cam Hổ Phách', rarity: 'rare', price: 350, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #fef3c7 18%, #fbbf24 45%, #d97706 65%, #fef08a 78%, #ffffff 88%, #92400e 100%); background-size: 250% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #d97706) drop-shadow(0 2px 0 #b45309) drop-shadow(0 3px 0 #78350f) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 8px rgba(245,158,11,0.6)); font-weight: 900; animation: nameShimmerGlint 2.3s linear infinite;' },
            { id: 'color_fire', name: 'Đỏ Huyết Lửa', rarity: 'rare', price: 400, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #fef08a 15%, #f97316 35%, #ef4444 55%, #b91c1c 75%, #ffffff 85%, #7f1d1d 100%); background-size: 280% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #dc2626) drop-shadow(0 2px 0 #b91c1c) drop-shadow(0 3px 0 #7f1d1d) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 10px rgba(239,68,68,0.7)); font-weight: 900; animation: nameFlameFlicker 1.8s ease-in-out infinite;' },
            { id: 'color_ocean', name: 'Xanh Đại Dương', rarity: 'rare', price: 450, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #dbeafe 18%, #60a5fa 45%, #2563eb 65%, #93c5fd 78%, #ffffff 88%, #1e3a8a 100%); background-size: 280% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #2563eb) drop-shadow(0 2px 0 #1d4ed8) drop-shadow(0 3px 0 #1e3a8a) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 8px rgba(59,130,246,0.6)); font-weight: 900; animation: nameGradientWave 2.3s linear infinite;' },
            { id: 'color_sakura', name: 'Hồng Anh Đào', rarity: 'rare', price: 500, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #fce7f3 18%, #f472b6 45%, #ec4899 65%, #fbcfe8 78%, #ffffff 88%, #be185d 100%); background-size: 250% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #db2777) drop-shadow(0 2px 0 #be185d) drop-shadow(0 3px 0 #831843) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 8px rgba(244,114,182,0.6)); font-weight: 900; animation: nameGradientWave 2s linear infinite;' },
            { id: 'color_frost', name: 'Băng Tuyết Cryo', rarity: 'rare', price: 500, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #f0f9ff 20%, #7dd3fc 45%, #0284c7 65%, #bae6fd 78%, #ffffff 88%, #0369a1 100%); background-size: 250% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #0284c7) drop-shadow(0 2px 0 #0369a1) drop-shadow(0 3px 0 #0c4a6e) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 10px rgba(56,189,248,0.7)); font-weight: 900; animation: nameGradientWave 2s linear infinite, nameFrostSparkle 2.8s ease-in-out infinite;' },
            { id: 'color_lime', name: 'Xanh Chanh Lime', rarity: 'rare', price: 550, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #f7fee7 18%, #a3e635 45%, #65a30d 65%, #d9f99d 78%, #ffffff 88%, #365314 100%); background-size: 250% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #65a30d) drop-shadow(0 2px 0 #4d7c0f) drop-shadow(0 3px 0 #365314) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 8px rgba(163,230,53,0.6)); font-weight: 900; animation: nameGradientWave 1.9s linear infinite;' },

            // Sử Thi (7)
            { id: 'color_emerald', name: 'Xanh Ngọc Lục', rarity: 'epic', price: 600, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #ecfdf5 18%, #34d399 45%, #059669 65%, #a7f3d0 78%, #ffffff 88%, #064e3b 100%); background-size: 250% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #059669) drop-shadow(0 2px 0 #047857) drop-shadow(0 3px 0 #064e3b) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 10px rgba(52,211,153,0.6)); font-weight: 900; animation: nameGradientWave 1.8s linear infinite;' },
            { id: 'color_aurora', name: 'Laser Aurora', rarity: 'epic', price: 750, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #fef08a 15%, #f97316 35%, #ef4444 55%, #ec4899 75%, #ffffff 85%, #be185d 100%); background-size: 280% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #ea580c) drop-shadow(0 2px 0 #c2410c) drop-shadow(0 3px 0 #7c2d12) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 10px rgba(249,115,22,0.7)); font-weight: 900; animation: nameGradientWave 1.5s linear infinite;' },
            { id: 'color_thunder', name: 'Sấm Sét Lôi Điện', rarity: 'epic', price: 800, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #fef08a 18%, #60a5fa 40%, #2563eb 60%, #fde047 75%, #ffffff 88%, #1e3a8a 100%); background-size: 300% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #2563eb) drop-shadow(0 2px 0 #1d4ed8) drop-shadow(0 3px 0 #1e3a8a) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 12px rgba(96,165,250,0.75)); font-weight: 900; animation: nameLightningFlash 2.2s infinite;' },
            { id: 'color_dark_magic', name: 'Ma Pháp Hắc Ám', rarity: 'epic', price: 850, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #f3e8ff 18%, #a855f7 45%, #6b21a8 65%, #c084fc 78%, #ffffff 88%, #3b0764 100%); background-size: 250% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #7c3aed) drop-shadow(0 2px 0 #581c87) drop-shadow(0 3px 0 #3b0764) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 12px rgba(168,85,247,0.75)); font-weight: 900; animation: nameVoidPulse 2.5s ease-in-out infinite;' },
            { id: 'color_mythic_plat', name: 'Bạch Kim Glitch', rarity: 'epic', price: 900, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #f8fafc 18%, #cbd5e1 45%, #64748b 65%, #ffffff 78%, #cbd5e1 88%, #334155 100%); background-size: 250% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #64748b) drop-shadow(0 2px 0 #475569) drop-shadow(0 3px 0 #1e293b) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 8px rgba(226,232,240,0.6)); font-weight: 900; animation: nameGradientWave 1.8s linear infinite, nameGlitchCut 3s infinite;' },
            { id: 'color_ruby', name: 'Hồng Ngọc Ruby', rarity: 'epic', price: 950, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #ffe4e6 18%, #fb7185 45%, #e11d48 65%, #fecdd3 78%, #ffffff 88%, #881337 100%); background-size: 250% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #e11d48) drop-shadow(0 2px 0 #be123c) drop-shadow(0 3px 0 #881337) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 10px rgba(251,113,133,0.7)); font-weight: 900; animation: nameShimmerGlint 2.2s linear infinite;' },
            { id: 'color_gradient_sunset', name: 'Hoàng Hôn Sunset', rarity: 'epic', price: 1000, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #fed7aa 15%, #f97316 35%, #ec4899 55%, #8b5cf6 75%, #ffffff 85%, #4c1d95 100%); background-size: 350% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #ea580c) drop-shadow(0 2px 0 #be185d) drop-shadow(0 3px 0 #581c87) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 10px rgba(249,115,22,0.7)); font-weight: 900; animation: nameGradientWave 1.8s linear infinite;' },

            // Huyền Thoại (5)
            { id: 'color_rainbow', name: 'Cầu Vồng 7 Màu', rarity: 'legendary', price: 1200, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #ef4444 14%, #f59e0b 28%, #10b981 42%, #06b6d4 56%, #3b82f6 70%, #8b5cf6 84%, #ec4899 100%); background-size: 350% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #d97706) drop-shadow(0 2px 0 #059669) drop-shadow(0 3px 0 #2563eb) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 12px rgba(239,68,68,0.65)); font-weight: 900; animation: nameGradientWave 1.6s linear infinite, nameHueShift 5s linear infinite;' },
            { id: 'color_galaxy_shift', name: 'Ngân Hà Galaxy', rarity: 'legendary', price: 1500, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #f3e8ff 15%, #c084fc 35%, #38bdf8 55%, #f472b6 75%, #ffffff 85%, #4f46e5 100%); background-size: 350% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #7c3aed) drop-shadow(0 2px 0 #0284c7) drop-shadow(0 3px 0 #312e81) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 12px rgba(168,85,247,0.75)); font-weight: 900; animation: nameGradientWave 1.4s linear infinite;' },
            { id: 'color_matrix', name: 'Matrix Cyber', rarity: 'legendary', price: 1600, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #dcfce7 18%, #4ade80 45%, #16a34a 65%, #86efac 78%, #ffffff 88%, #14532d 100%); background-size: 250% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #16a34a) drop-shadow(0 2px 0 #15803d) drop-shadow(0 3px 0 #14532d) drop-shadow(0 4px 2px rgba(0,0,0,0.7)) drop-shadow(0 0 12px rgba(74,222,128,0.8)); font-weight: 900; animation: nameGradientWave 1.3s linear infinite, nameMatrixPulse 2s ease-in-out infinite;' },
            { id: 'color_emperor', name: 'Đế Vương Hoàng Kim', rarity: 'legendary', price: 1800, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #fffbeb 14%, #fef08a 28%, #f59e0b 48%, #d97706 68%, #ffffff 82%, #78350f 100%); background-size: 300% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #d97706) drop-shadow(0 2px 0 #b45309) drop-shadow(0 3px 0 #78350f) drop-shadow(0 4px 2px rgba(0,0,0,0.75)) drop-shadow(0 0 14px rgba(253,211,77,0.85)); font-weight: 900; animation: nameShimmerGlint 1.8s linear infinite, nameDivineGlow 2.5s ease-in-out infinite;' },
            { id: 'color_divine_light', name: 'Ánh Sáng Thần Thánh', rarity: 'legendary', price: 2000, textStyle: 'background-image: linear-gradient(135deg, #ffffff 0%, #fef9c3 14%, #ffffff 28%, #fcd34d 48%, #f59e0b 68%, #ffffff 82%, #b45309 100%); background-size: 300% 100%; -webkit-background-clip: text; -webkit-text-fill-color: transparent; filter: drop-shadow(0 1px 0 #f59e0b) drop-shadow(0 2px 0 #d97706) drop-shadow(0 3px 0 #78350f) drop-shadow(0 4px 3px rgba(0,0,0,0.8)) drop-shadow(0 0 16px rgba(253,211,77,0.95)); font-weight: 900; animation: nameShimmerGlint 1.5s linear infinite, nameDivineGlow 2s ease-in-out infinite;' }
          ],
          banner: [
            // Common (3)
            { id: 'banner_default', name: 'Mặc định', rarity: 'common', price: 0, bgStyle: '' },
            { id: 'banner_gold', name: 'Hoàng Gia Gold', rarity: 'common', price: 200, bgStyle: 'background: linear-gradient(135deg, #78350f 0%, #b45309 35%, #f59e0b 70%, #fef08a 100%);' },
            { id: 'banner_forest', name: 'Rừng Đêm Dạ Quang', rarity: 'common', price: 300, bgStyle: 'background: linear-gradient(135deg, #064e3b 0%, #047857 35%, #10b981 70%, #6ee7b7 100%);' },

            // Rare (3)
            { id: 'banner_cyber', name: 'Cyberpunk Neon 2026', rarity: 'rare', price: 400, bgStyle: 'background: linear-gradient(135deg, #3b0764 0%, #6b21a8 35%, #a855f7 70%, #38bdf8 100%);' },
            { id: 'banner_sakura', name: 'Hoa Anh Đào Sakura', rarity: 'rare', price: 600, bgStyle: 'background: linear-gradient(135deg, #831843 0%, #be185d 35%, #ec4899 70%, #fbcfe8 100%);' },
            { id: 'banner_sunset', name: 'Sóng Biển Hoàng Hôn', rarity: 'rare', price: 700, bgStyle: 'background: linear-gradient(135deg, #1e1b4b 0%, #431407 30%, #ea580c 70%, #fcd34d 100%);' },

            // Epic (2)
            { id: 'banner_space', name: 'Vũ Trụ Starry Night', rarity: 'epic', price: 900, bgStyle: 'background: linear-gradient(135deg, #020617 0%, #1e1b4b 35%, #4338ca 70%, #818cf8 100%);' },
            { id: 'banner_meteor', name: 'Thiên Thạch Rực Rỡ', rarity: 'epic', price: 1200, bgStyle: 'background: linear-gradient(135deg, #450a0a 0%, #991b1b 35%, #ea580c 70%, #fde047 100%);' },

            // Legendary (1)
            { id: 'banner_cinema', name: 'Bom Tấn Rạp Phim', rarity: 'legendary', price: 1500, bgStyle: 'background: linear-gradient(135deg, #450a0a 0%, #b91c1c 30%, #f59e0b 70%, #fef08a 100%); background-size: 200% 200%; animation: shopRainbowShift 4s ease infinite;' }
          ],
          badge: [
            { id: 'badge_default', name: 'LV.15 Mặc định', rarity: 'common', price: 0, badgeText: 'LV.15', badgeClass: '' },
            { id: 'badge_motphim', name: 'Mọt Phim', rarity: 'rare', price: 200, badgeText: 'Mọt Phim', badgeClass: 'pink-cute' },
            { id: 'badge_cinephile', name: 'Cinephile', rarity: 'rare', price: 250, badgeText: 'Cinephile', badgeClass: 'cyber-cyan' },
            { id: 'badge_vip', name: 'VIP PRO Hoàng Kim', rarity: 'epic', price: 500, badgeText: 'VIP PRO', badgeClass: 'vip-gold' },
            { id: 'badge_vvip', name: 'VVIP Lam Ngọc', rarity: 'legendary', price: 800, badgeText: 'VVIP', badgeClass: 'blue-vvip' },
            { id: 'badge_admin', name: 'ADMIN TOP 1', rarity: 'legendary', price: 1200, badgeText: 'ADMIN TOP 1', badgeClass: 'admin-rainbow' }
          ]
        };

  window.AP_PROFILE_SHOP_DATA = {
    FRAME_VN_MAP: FRAME_VN_MAP,
    allShopData: allShopData
  };
})();
