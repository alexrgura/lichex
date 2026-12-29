use hexchess_engine::{
    board::PieceKind,
    eval::EvalWeights,
    game::GameState,
    hex_fen,
    mcts::{HeuristicEvaluator, MctsSearch},
};

fn main() -> Result<(), &'static str> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let [fen, simulations] = args.as_slice() else {
        return Err("Usage: lichex-move FEN SIMULATIONS");
    };
    let simulations = simulations
        .parse::<u32>()
        .ok()
        .filter(|n| (1..=20_000).contains(n))
        .ok_or("Invalid simulation count")?;
    let game = GameState::from_board(hex_fen::read(fen)?);
    let played = if game.is_game_over() {
        // Lichex adjudicates the round. Zero may consider a position drawn while
        // Lichex still requires a move.
        game.legal_moves()
            .iter()
            .next()
            .copied()
            .ok_or("No legal moves")?
    } else {
        let evaluator = HeuristicEvaluator::new(EvalWeights::default());
        MctsSearch::new(Box::new(evaluator))
            .search(&game, simulations)
            .best_move
    };
    let promotion = match played.promotion {
        Some(PieceKind::Queen) => "q",
        Some(PieceKind::Rook) => "r",
        Some(PieceKind::Bishop) => "b",
        Some(PieceKind::Knight) => "n",
        Some(_) => return Err("Invalid promotion"),
        None => "",
    };
    let from = played.from.to_notation().ok_or("Invalid origin")?;
    let to = played.to.to_notation().ok_or("Invalid destination")?;
    println!("{from}{to}{promotion}");
    Ok(())
}
